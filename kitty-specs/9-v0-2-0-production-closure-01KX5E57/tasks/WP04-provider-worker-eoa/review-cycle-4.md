---
affected_files: []
cycle_number: 4
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-11T12:37:50Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP04
---

# WP04 Review Cycle 3 — Changes Requested

## Verdict

Reject WP04. Cycle 2 correctly closed several safety gaps (durable pre-sign marker, strict duplicate classification, URI wallet-ref translation, bounded health probes, handler drain/key sealing, response-size bounding, and child-environment minimization), but FR-012/FR-013 and the provisioning/permission invariants still have reproducible blocking failures. Green repository tests do not cover the failing production-shaped paths below.

## Blocking findings

### 1. HIGH — The actual pinned EOA SDK remains incompatible with accepted runtime configurations and production-shaped operation inputs

- The Gateway accepts `PORTKEY_EOA_NETWORK=testnet` at `src/config/eoa-runtime.ts:5,27-29`; the worker accepts it at `provider-worker/index.ts:77,90-92` and passes it directly to `getConfig` at `provider-worker/providers/eoa.ts:463-480`. The lockfile pins `@portkey/eoa-agent-skills@1.2.6` at `pnpm-lock.yaml:520-522`, whose installed `lib/types.ts:5` permits only `mainnet` and whose `lib/config.ts:7-30` throws for `testnet`. Real Bun probe result: `Unknown network "testnet". Supported: mainnet`.
- Fee preview resolves the wallet from `fromAddress` at `provider-worker/providers/eoa.ts:502-519`, but `walletAddressFromRef` at `:736-751` strips only a storage URI, not the Gateway's chain-qualified `ELF_<base>_<chain>` address produced by `src/services/transfer-service.ts:145-170`. A real 1.2.6 encrypted-wallet probe returned `{baseAddressLookup:true, chainQualifiedLookup:false}`. The test at `tests/provider-contract/eoa-worker.test.ts:318-346` replaces `resolvePrivateKey`, so it cannot catch this failure.
- The `CONTRACT_WRITE` branch passes a chain-qualified contract address through unchanged at `provider-worker/providers/eoa.ts:592-597`; a production-path probe observed `contractAtReceived:"ELF_BASEADDRESS_AELF"`. The only provider signed request is hard-coded to `TRANSFER` at `tests/provider-contract/eoa-worker.test.ts:579-589`, while `tests/integration/contract-write-prepare-send.test.ts:612-654` fabricates a successful RPC result. Removing the real contract-signing branch would leave those tests green.

Required remediation/evidence: align the accepted network enum with the exact pinned package (or implement and document a validated tDVV/testnet compatibility adapter), normalize wallet and contract addresses before official SDK calls, and add real-module controlled-node tests for both transfer fee and contract-write preparation. The tests must retain the actual 1.2.6 `resolvePrivateKey`/config and actual aelf contract method behavior rather than replacing the behavior under review.

### 2. HIGH — Post-create provisioning crashes leave an unrecoverable orphan and the Gateway identity is not the owner-scoped idempotency identity

`provider-worker/providers/eoa.ts:143-178` persists `PREPARING`, creates the encrypted SDK wallet, and only then records the public result. If the process dies after create, `provider-worker/journal.ts:381-393,458-465` permanently maps the residual marker to `DISPATCH_INTEGRITY_ERROR`; neither retry nor `getProvision` can recover the already-created wallet. The test at `tests/provider-contract/eoa-worker.test.ts:106-125` explicitly locks in fail-closed/orphan behavior instead of the recovery required by `spec.md:38-44`.

Cross-instance provisioning is also not coalesced: the `EEXIST` path at `provider-worker/journal.ts:404-410` does not reread/wait for the winner. A two-journal probe produced one success and one integrity error. Finally, `src/adapters/portkey-eoa-runtime-provider.ts:235-243,470-475` hashes owner plus label rather than accepting the Gateway provisioning/idempotency identity. Two legitimate creates for one owner and label therefore alias the same provider wallet.

Required remediation/evidence: pass the durable owner-scoped provisioning identity across the adapter/RPC boundary; make SDK-created wallet metadata recoverable by that identity after restart; coalesce or return an explicit bounded in-progress result for another process's winner; and prove same-id/same-payload, same-id/different-payload, different-id/same-label, cross-process concurrency, post-create crash, poll, and restart without a second SDK create or orphan.

### 3. HIGH — Managed lifecycle is not a production-safe launch/termination contract

- `src/config/provider-worker.ts:21,87-91` hard-codes `bun run provider-worker/index.ts`, while `src/workers/provider-worker-supervisor.ts:117-121` supplies no `cwd`. The built artifact is not used. The same actual supervisor/worker probe was healthy from the repository root but returned `{mode:"managed",running:false,healthy:false}` from `/tmp`; even an absolute `PORTKEY_WORKER_COMMAND` cannot repair the relative argument. The smoke test at `tests/provider-contract/provider-worker.test.ts:442-476` bypasses this path by launching an absolute build output directly.
- After SIGTERM timeout, `src/workers/provider-worker-supervisor.ts:223-233` ignores both `kill()` results and the second `waitForExit()` result, then clears the child handle. `tests/provider-contract/provider-worker.test.ts:423-438` uses a child that never emits `exit` and nevertheless expects `stop()` to succeed. The supervisor can therefore report stopped while the child/handles are not known to be closed.

Required remediation/evidence: launch a repository-owned absolute/built entrypoint independent of caller cwd (or make validated args/cwd explicit configuration), and fail loud while retaining truthful state if SIGKILL does not produce a confirmed exit. Exercise the actual app-managed path from a non-repository cwd and an unkillable process fixture.

### 4. HIGH — Fragmented multi-frame input can execute a side effect and then return `INVALID_REQUEST`

At `provider-worker/server.ts:185-217`, the first complete frame immediately starts the handler while `completed` remains false and the original buffer remains present. A second frame arriving in a later chunk can therefore call `failInvalid` after signing/submission has already begun. A controlled probe (valid frame, 5 ms delay, second frame, blocked handler) returned `{responseCode:"INVALID_REQUEST",handlerCalls:1}`. The existing multi-frame test at `tests/provider-contract/provider-worker.test.ts:82-110` sends both frames in one write and misses this state transition.

Required remediation/evidence: implement an explicit one-request connection state machine so a protocol-rejected exchange cannot be represented as an unexecuted request after its handler has run; add split/trickled multi-frame tests around blocked prepare and submit handlers and assert the externally observable side-effect/result contract.

### 5. HIGH — Production startup accepts unsafe journal files and advertises the journal as ready

`EncryptedDispatchJournal.initialize` validates only the directory at `provider-worker/journal.ts:501-521`. Record ownership/mode is deferred until a specific read at `:578-600`. Consequently `open({production:true})` succeeds with a pre-existing `0644` journal record, and the router unconditionally reports `journalReady:true` at `provider-worker/rpc.ts:48-53`. The current permission test at `tests/unit/worker-journal.test.ts:156-171` also opens successfully and checks failure only on `getPublic`. Independent probe result: `{productionStartupAcceptedBroadJournal:true}`.

This contradicts NFR-010 (`spec.md:122`) and makes readiness inaccurate. Required remediation/evidence: validate all existing journal/provision records (type, owner, mode, bounded size/name) before readiness, or report journal not ready and refuse serving; add a production startup/health test for broad, wrong-type, wrong-owner where supported, and corrupt existing records.

### 6. MEDIUM — Socket identity checks narrow but do not close the replacement race required by cycle 2

`provider-worker/server.ts:330-334` performs `lstat` and then a separate path-based `unlink`; cleanup repeats the pattern at `:375-383`. A same-UID process can replace the pathname after the check and before the unlink syscall, causing the new socket to be removed. The only pre-existing socket test at `tests/provider-contract/provider-worker.test.ts:250-267` covers a live broad-mode socket, not stale/live/wrong-type/replacement interleavings.

Required remediation/evidence: use a design that cannot unlink a post-check replacement (for example fail closed on pre-existing production endpoints plus an owner-only lifecycle lock/lease), and add deterministic replacement tests for startup failure and shutdown cleanup.

### 7. MEDIUM — The anti-pattern gate finds dead production surfaces, synthetic FR coverage, and a silent empty portfolio field

- New public symbols `EncryptedDispatchJournal.getPrepared` (`provider-worker/journal.ts:310-321`) and `isWorkerMethodName` (`provider-worker/rpc.ts:90-92`) have zero production callers.
- New Gateway adapter methods `getPortfolio`, `getTokenList`, and `viewContract` at `src/adapters/portkey-eoa-runtime-provider.ts:345-375` are not composed: `src/app.ts:211-222` still uses the separate contract provider and `createUnavailablePortfolioProvider`. The worker implementations therefore do not make these new Gateway surfaces live.
- `provider-worker/providers/eoa.ts:204-213` always reports `nfts: []` without declaring an unsupported capability or provider degradation, conflating “not queried” with “none”.
- As described in finding 1, contract-write FR coverage is a literal fake; the pinned fee test replaces the failing SDK binding. Both would stay green if the relevant production behavior were removed.

Required remediation/evidence: remove unneeded public surfaces or compose them into a real caller; represent unsupported portfolio capabilities honestly; and replace synthetic fixtures with production-shaped identifiers and tests coupled to the actual official SDK path.

## Prior nine findings — cycle 3 disposition

1. Post-sign crash recovery: **PASS** — durable `PREPARING` marker precedes signing; restart fails closed and Gateway marks UNKNOWN without a second signature (`provider-worker/journal.ts:211-299`, `src/services/dispatch-service.ts:282-291`).
2. Production app composition: **FAIL** — primary worker injection/hooks now exist (`src/app.ts:197-233,311-348`), but managed launch depends on cwd and new portfolio/view worker paths remain uncomposed.
3. Actual pinned SDK compatibility: **FAIL** — txId helper and `{ fee }` output shape are corrected, but accepted `testnet`, chain-qualified fee wallet lookup, and contract address handling still fail real compatibility.
4. Duplicate error binding to txId: **PASS** — explicit nested codes/messages, negative cases, and mismatched referenced txId are handled at `provider-worker/providers/eoa.ts:781-865`; marking occurs only after validation.
5. URI wallet-ref translation: **PASS** — strict canonical translation at `src/services/dispatch-service.ts:491-515` round-trips the generated storage URI.
6. Spawn/deadline/drain/key lifecycle: **FAIL** — async spawn failure, wall-clock health deadline, handler drain and key sealing are fixed, but unconfirmed SIGKILL is silently treated as stopped.
7. Concurrent/cross-restart provisioning and permissions: **FAIL** — wallet path permissions are improved, but crash recovery/cross-process convergence remain broken; production journal readiness also accepts unsafe existing records.
8. Socket/framing/environment hardening: **FAIL** — server response bounds and explicit secret env allowlist pass; fragmented multi-frame execution and path-replacement unlink remain open.
9. Shared-file coordination: **PASS** — commits `c91b996` and `5207521` explicitly record WP01/WP03/WP07 ownership coordination.

## Contract round-trip

- `contracts/production-closure-contract.md:181-282` RPC envelopes, the 15-method closed set, prepare/submit shapes, error sanitization, and signed-byte exclusion round-trip. The closed method set has a byte-for-byte test mirror at `tests/unit/provider-worker-contract.test.ts:269-287`.
- CA-only methods are orthogonal to WP04 and remain assigned to WP06.
- Wallet provisioning round-trip **fails** because the owner-scoped idempotency/provisioning identity is not passed and a post-create crash cannot recover.
- FR-013 configured runtime round-trip **fails** for an accepted `testnet` value and production-shaped chain-qualified SDK inputs.

## Anti-pattern matrix

1. Dead code: **FAIL** — zero-caller public journal/RPC helpers and uncomposed adapter methods.
2. Synthetic-fixture test: **FAIL** — fee replaces real key resolution; contract-write returns a literal prepared result without executing the real SDK branch.
3. Silent empty return: **FAIL** — portfolio hard-codes `nfts: []` without a capability/degradation contract.
4. FR coverage: **FAIL** — FR-012 non-root managed launch and FR-013 testnet/fee/contract-write behavior are untested.
5. Frozen surface: **PASS** — WP04 implementation commits do not modify the frozen worker contract or mission contract; dependency commits are outside WP04 ownership.
6. Locked decision: **FAIL** — post-create crash leaves an orphan wallet, contradicting the mission's explicit no-orphan recovery rule (`spec.md:38-44`).
7. Shared-file ownership: **PASS** — explicit coordination is recorded in commit messages `c91b996`/`5207521`.
8. Production fragility: **PASS** for the checklist's narrow “new raise” test — production throws are sanitized/fail-loud; the cwd, child-exit and framing defects above block on their own criteria.

## Verification evidence

- `pnpm worker:build`: PASS (88 modules, 0.64 MB).
- Prompt test command after supplying the installed Node binary on PATH: PASS, 386 passed / 3 skipped (the command actually ran the full 53-file suite). A true three-file focused run also passed 36/36.
- Provider-worker TypeScript check: PASS.
- `pnpm lint`: PASS.
- `pnpm build`: PASS.
- `pnpm test:security`: PASS; secret scan clean, 23 executed security/secret tests passed (6 name-filtered tests skipped).
- `pnpm test:contract`: PASS, 18/18.
- `pnpm test:provider`: PASS, 29/29.
- Initial Vitest invocation did not enter tests because this shell lacked `node` on PATH; rerun used `/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin` and passed.
- One auxiliary run observed the trickle fixture's unhandled `EPIPE`; later full/provider reruns passed. This is consistent with the framing fixture needing stronger socket cleanup.
- Live probes: mainnet config accepted / testnet rejected by actual 1.2.6; base wallet lookup passed / chain-qualified lookup failed; contract write passed the chain-qualified address unchanged; production journal startup accepted a `0644` record; managed worker healthy from repo root but unhealthy from `/tmp`; fragmented second frame returned `INVALID_REQUEST` after one handler call; provisioning post-create restart returned integrity errors without a second create but left the first wallet unrecoverable.

## Downstream impact

WP06 and WP07 depend on WP04 and must rebase/revalidate after corrections, especially provisioning identity/recovery, worker method composition, managed lifecycle, readiness and framing semantics.
