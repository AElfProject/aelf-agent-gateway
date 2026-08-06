---
work_package_id: WP04
title: One-effect Token worker dispatch
dependencies:
- WP01
requirement_refs:
- FR-004
- FR-006
- FR-008
- FR-009
- NFR-001
- C-004
tracker_refs: []
planning_base_branch: codex/12-live-transaction-acceptance
merge_target_branch: codex/12-live-transaction-acceptance
branch_strategy: Planning artifacts for this mission were generated on codex/12-live-transaction-acceptance. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/12-live-transaction-acceptance unless the human explicitly redirects the landing branch.
subtasks:
- T019
- T020
- T021
- T022
- T023
- T024
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: provider-worker/
create_intent:
- tests/provider-contract/token-worker-dispatch.test.ts
execution_mode: code_change
model: ''
owned_files:
- src/adapters/provider-worker-contract.ts
- provider-worker/providers/domain-contract-planner.ts
- provider-worker/providers/eoa.ts
- provider-worker/rpc.ts
- tests/provider-contract/token-worker-dispatch.test.ts
- tests/provider-contract/domain-worker-planner.test.ts
- tests/provider-contract/provider-worker-rpc.test.ts
- tests/unit/provider-worker-contract.test.ts
- tests/integration/domain-dispatch-exactly-once.test.ts
- tests/failpoint/dispatch-crash-matrix.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# WP04: One-effect Token worker dispatch

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Extend the existing isolated provider worker so every curated fungible-Token stage maps to exactly one reviewed contract call, one signed transaction, and at most one broadcast effect for its immutable intent.
Preserve the existing encrypted journal, atomic dispatch claim, duplicate-send behavior, and public-error boundary without introducing a second transaction system or a provider-native dispatcher.

## Context

Mission 12 adds a curated quote-first Token lifecycle on top of the Gateway's existing immutable prepare, same-owner approval, prepareId-only send, worker journal, and reconciliation pipeline.
WP01 is the sole dependency and defines the Token operation kinds, canonical payloads, prerequisite links, chain constraints, and persistence invariants consumed here.
WP03 depends on this package and will expose the public Token prepare/send API; its send request must remain exactly `{ prepareId }` with `additionalProperties: false`.

The worker RPC is an internal server-generated boundary, not an agent-facing escape hatch.
It may carry durable dispatch identity fields needed by the existing journal, but it must never accept arbitrary provider tool names, raw contract methods, raw provider payloads, signed bytes, credentials, or a public send payload broader than `prepareId`.

The approved one-effect mapping is closed and explicit:

1. `TOKEN_SEED_PAYMENT_APPROVE` signs one AELF MultiToken `Approve` for ELF, with the reviewed SymbolRegister spender and an exact-or-lower approved amount.
2. `TOKEN_SEED_PURCHASE` signs one AELF SymbolRegister `Buy` using the immutable quoted symbol and reviewed `issueTo` address.
3. `TOKEN_SEED_APPROVE` signs one AELF MultiToken `Approve` for the confirmed SEED, amount `1`, to the reviewed TokenAdapter spender.
4. `TOKEN_CREATE` signs one AELF TokenAdapter `CreateToken` call using the immutable, bounded creation payload and reviewed issue-chain value.
5. `TOKEN_ISSUE` signs one tDVV ProxyAccount `ForwardCall` targeting MultiToken `Issue`, using a previously derived proxy issuer/hash and canonical encoded `IssueInput`.

These are separate intents and separate approvals.
The worker must not call the pinned eForest high-level write helpers because those helpers can check allowance, approve, buy, save backend state, synchronize, or issue as a composite workflow.
Read-only quote, allowance, token-info, proxy-account, and contract discovery happen before immutable preparation in the provider/service layers; they are not repeated while signing or broadcasting.

No Token purchase is authorized by this package.
The purchase path becomes callable only after the independent Token cap has been separately approved and represented in the immutable intent established by upstream policy.
The worker provides defense in depth by rejecting missing, stale, mismatched, mutable, or over-broad purchase bindings; it must not invent a cap, infer approval, re-quote, or increase an allowance.

### Subtask T019: Extend the closed worker protocol for Token effects

**Purpose**

Make the five Token effect kinds first-class members of the versioned worker dispatch contract while retaining exact-field parsing, closed capability negotiation, and secret-safe payload validation.

**Steps**

1. Update `src/adapters/provider-worker-contract.ts` to consume the Token operation kinds supplied by WP01 rather than duplicating string unions when a shared typed source exists.
2. Add exactly these effect-level operations to the closed domain/worker dispatch set:
   - `TOKEN_SEED_PAYMENT_APPROVE`
   - `TOKEN_SEED_PURCHASE`
   - `TOKEN_SEED_APPROVE`
   - `TOKEN_CREATE`
   - `TOKEN_ISSUE`
3. Keep the operation list deterministic because request parsing, response parsing, health checks, and exact-catalog tests compare the full ordered set.
4. Preserve `PrepareDispatchRequest` as an internal immutable dispatch request containing only server-derived dispatch identity, wallet reference, operation, chain, and safe public metadata.
5. Do not add a provider name, provider method, generic contract call, raw transaction, signed transaction, private key, mnemonic, keystore, auth token, API key, or arbitrary options bag.
6. Retain exact-key rejection for requests and results; an unknown Token field must fail with a sanitized integrity/request error instead of being ignored.
7. Ensure Token payloads pass through the existing bounded public-JSON validator so forbidden secret-like field names, excessive size/depth/node count, prototype keys, and machine-specific diagnostics remain rejected.
8. Keep `SubmitDispatchRequest` bound to the journaled `dispatchRef`, `prepareId`, `payloadHash`, `txId`, and `signedDigest`; do not add any ability to replace bytes or re-plan a transaction at submit time.
9. Preserve the distinction between the public Gateway send body and internal RPC: public send is prepareId-only, while every other dispatch field is resolved from persisted server state.
10. Update parser fixtures in the owned tests for the expanded closed operation set and prove an unrecognized Token operation is rejected.

**Files**

- Modify `src/adapters/provider-worker-contract.ts` (targeted enum/type/parser changes; avoid unrelated protocol churn).
- Modify `tests/provider-contract/provider-worker-rpc.test.ts` only where closed capability expectations belong.
- Modify `tests/provider-contract/domain-worker-planner.test.ts` only for shared Token request fixtures used by later subtasks.

**Validation**

- TypeScript exhaustiveness checks compile with all five Token operations.
- Exact worker request parsing accepts valid immutable Token dispatches and rejects extra or forbidden fields.
- Health capability parsing requires the complete deterministic operation list.
- No serialized RPC request or response includes raw signed bytes or secret-bearing fields.

### Subtask T020: Plan one exact contract call for each Token intent

**Purpose**

Translate canonical Token intent metadata into a single immutable `DomainContractOperation` while rejecting chain drift, contract drift, quote drift, prerequisite drift, allowance inflation, and mutable method selection.

**Steps**

1. Extend `provider-worker/providers/domain-contract-planner.ts` through the existing `planDomainContractOperation` and `assertPersistedDomainIntentMetadata` path.
2. Reuse WP01's Token payload validators and canonical metadata; do not introduce a looser worker-only payload shape.
3. Keep the immutable envelope exact: `domainKind`, `chainId`, `workflowId`, `workflowStage`, `domainPayload`, `providerSnapshot`, and `summary` only.
4. Require `record.domainKind === request.operation`, `record.chainId === request.chainId`, and a recomputed canonical payload hash equal to `request.payloadHash` before planning any call.
5. For `TOKEN_SEED_PAYMENT_APPROVE`:
   - require chain `AELF` and stage `PREREQUISITE`;
   - bind the configured MultiToken contract and SymbolRegister spender from the reviewed snapshot;
   - fix method `Approve`, symbol `ELF`, and amount to the immutable exact allowance;
   - reject zero, non-canonical, or above-cap amounts according to WP01 policy metadata.
6. For `TOKEN_SEED_PURCHASE`:
   - require chain `AELF` and stage `TARGET`;
   - fix the contract to reviewed SymbolRegister and method to `Buy`;
   - bind `symbol` and `issueTo` to the unexpired quote-backed immutable payload;
   - require the quote/cap/contract-set bindings defined by WP01, without making a network call;
   - reject any payload that asks the worker to approve ELF as part of purchase.
7. For `TOKEN_SEED_APPROVE`:
   - require chain `AELF` and stage `PREREQUISITE`;
   - bind MultiToken, TokenAdapter, confirmed SEED symbol, spender, and amount `1`;
   - reject arbitrary amounts, payment symbols, spenders, or a missing same-workflow prerequisite binding.
8. For `TOKEN_CREATE`:
   - require chain `AELF` and stage `TARGET`;
   - fix TokenAdapter and method `CreateToken` from the reviewed contract snapshot;
   - copy only the typed creation fields validated by WP01;
   - ensure purchased symbol, SEED symbol, owner/issuer, total supply, decimals, burnability, external info, and issue-chain numeric value match the immutable reviewed projection;
   - reject backend-save or cross-chain-sync instructions because they are not part of this on-chain effect.
9. For `TOKEN_ISSUE`:
   - enforce the Mission 12 target-chain policy, including tDVV for the live acceptance issue;
   - bind the reviewed ProxyAccount and MultiToken contracts;
   - fix outer method `ForwardCall` and inner method `Issue`;
   - derive or consume only confirmed create/token-info evidence for proxy issuer and proxy-account hash;
   - encode the canonical `IssueInput` fields `symbol`, `amount`, `memo`, and `to` into the reviewed ForwardCall argument format;
   - never accept a client-selected raw byte string or generic inner method.
10. Use exact contract-key assertions per Token kind so extra provider contracts cannot silently widen capability.
11. Return a deeply immutable public operation object and translate all validation failures to sanitized `DISPATCH_INTEGRITY_ERROR` results.
12. Do not call `buySeed`, `createToken`, `issueToken`, MCP tools, provider CLI entrypoints, backend save/sync APIs, or any helper that can produce multiple transactions.

**Files**

- Modify `provider-worker/providers/domain-contract-planner.ts` (Token branches, exact-key checks, canonical encoding helpers).
- Modify `tests/provider-contract/domain-worker-planner.test.ts` (table-driven exact mappings and tamper cases).

**Validation**

- Each valid Token fixture yields one `{ contractAddress, methodName, params }` object and no side effects.
- Contract, method, parameter, chain, stage, quote, cap, prerequisite, proxy, or payload-hash tampering fails closed.
- Planner tests prove approvals are exact and separate from purchase/create.
- Issue tests decode the ForwardCall argument and compare the canonical typed `IssueInput`, not an opaque fixture string.

### Subtask T021: Keep EOA signing and submission one-effect and journal-backed

**Purpose**

Route Token plans through the existing EOA signer so one immutable intent creates one signed journal record and submit always rebroadcasts the same encrypted-journal bytes instead of rebuilding or re-signing.

**Steps**

1. Extend `provider-worker/providers/eoa.ts` only at the closed domain-operation resolution seam; retain the current `prepareDispatchOnce` and `submitDispatchOnce` lifecycle.
2. Resolve a Token operation exclusively through `planDomainContractOperation`; do not add a parallel provider SDK write path.
3. Call exactly one contract method's `getSignedTx` for one claimed Token dispatch.
4. Calculate the transaction ID from the resulting bytes, persist the signed digest and encrypted bytes before returning `SIGNED`, and zero temporary buffers in `finally` paths.
5. On duplicate/concurrent prepare for the same identity, return the journaled prepared result or coalesced promise without calling the signer again.
6. On duplicate/concurrent submit, load and submit the exact journaled bytes; never invoke planning, allowance checks, quote calls, token-info reads, proxy reads, or signing from submit.
7. Preserve node duplicate/already-known normalization as the same transaction outcome rather than treating it as permission to build another transaction.
8. Reject a reused `dispatchRef` whose prepareId, payload hash, wallet, operation, chain, txId, or signed digest differs from the journal identity.
9. Ensure a failure before journal persistence is retriable without claiming a broadcast occurred; a failure after persistence recovers the same bytes.
10. Keep unknown/integrity-mismatched outcomes fail-closed for reconciliation; never guess success and never prepare a replacement intent.
11. Keep wallet secret resolution inside the worker and preserve all existing buffer wiping, sanitized errors, and encrypted journal boundaries.
12. Add no logging of immutable provider payloads, raw RPC responses, transaction bytes, wallet addresses tied to private identity, or environment configuration.

**Files**

- Modify `provider-worker/providers/eoa.ts` (minimal Token routing and any narrowly scoped typed helper required for canonical issue encoding).
- Create `tests/provider-contract/token-worker-dispatch.test.ts` (focused one-effect signer/submit contract tests).

**Validation**

- One prepare produces one signer call, one txId, one signed digest, and one encrypted journal entry.
- One or 100 duplicate submits produce one business submission and the same durable result/in-progress response.
- A restarted worker recovers the same txId and signed digest without signing again.
- Assertions inspect counters and public metadata only; signed bytes remain test-local and never appear in RPC snapshots or errors.

### Subtask T022: Advertise Token capability without exposing a dispatcher

**Purpose**

Keep worker capability negotiation accurate for runtime readiness while ensuring RPC routing exposes only the existing fixed methods and cannot be used as a generic Token/provider execution API.

**Steps**

1. Update `provider-worker/rpc.ts` only as required for the expanded closed operation list and current signer routing.
2. Keep `workerMethodValues` unchanged unless an already-approved contract requires otherwise; Token stages use `prepareDispatch`, `submitDispatch`, and `getDispatch`, not new provider-native methods.
3. Make `health.dispatchOperations` advertise the exact expanded list so Gateway startup/readiness can fail when a worker lacks required Token effects.
4. Preserve `health` as non-secret metadata: protocol version, journal readiness, method list, and dispatch operation list only.
5. Keep Token operations EOA-only for this release unless WP01 explicitly provides a reviewed CA contract; reject unsupported wallet-type combinations rather than falling through to another signer.
6. Preserve CA fallback only for exact missing-record cases already supported by the router; Token validation/provider/integrity failures must not be retried through another provider.
7. Sanitize all planner, signer, journal, node, and SDK failures through the existing public error catalog.
8. Add negative tests for invented RPC methods such as `executeProvider`, `sendRawTransaction`, `buySeed`, `createToken`, and `issueToken`.
9. Add negative tests showing a request cannot carry a private key, signed bytes, raw provider response, provider command, or mutable contract method.
10. Assert capability order remains stable and the router delegates a Token prepare exactly once to the selected EOA signer.

**Files**

- Modify `provider-worker/rpc.ts` (capability and routing guard only if needed).
- Modify `tests/provider-contract/provider-worker-rpc.test.ts` (capability, routing, fallback, and rejection coverage).
- Modify `src/adapters/provider-worker-contract.ts` if parser-level rejection is the correct owning layer.

**Validation**

- Health succeeds only when the closed worker contract and expanded dispatch set agree.
- Unsupported methods and wallet types return sanitized non-retriable errors.
- No Token-specific high-level worker method exists.
- Public RPC results contain identifiers and state only, never credentials, signed bytes, raw transactions, provider payloads, or local paths.

### Subtask T023: Add exhaustive Token worker provider-contract tests

**Purpose**

Prove the five-stage mapping, one-effect invariant, chain boundaries, cap/allowance restrictions, and secret boundary independently of live providers or funded wallets.

**Steps**

1. Build table-driven fixtures in `tests/provider-contract/token-worker-dispatch.test.ts` using WP01's canonical Token metadata builders.
2. Cover all five effect kinds and assert their exact outer contract, method, and typed parameter object.
3. For both approval kinds, assert the amount is exact and the reviewed spender cannot be replaced.
4. For purchase, assert only SymbolRegister `Buy` is planned; signer, submit, and provider call counts must remain zero when the Token cap binding is missing or unapproved.
5. For create, assert the worker does not invoke eForest's composite `createToken`, backend save, sync trigger, or polling behavior.
6. For issue, decode and compare canonical protobuf/ForwardCall data and reject arbitrary encoded bytes, proxy issuer, proxy hash, target contract, inner method, recipient, symbol, or amount.
7. Add contract-set drift cases: missing required key, extra key, changed address, wrong chain address, and stale snapshot.
8. Add immutable-envelope drift cases: changed kind, workflow stage, workflow ID, payload hash, summary, quote, or prerequisite reference.
9. Add public-boundary cases for forbidden keys including `privateKey`, `mnemonic`, `keystore`, `providerPayload`, `rawTransaction`, `signedBytes`, and `authorization`.
10. Assert all failures are deterministic, sanitized, and non-broadcasting.
11. Use fake SDKs and deterministic addresses/bytes only; do not read local credentials, environment secrets, real wallets, provider production APIs, or public nodes.
12. Keep fixtures small enough to reveal the exact reviewed call rather than snapshotting broad provider objects.

**Files**

- Create `tests/provider-contract/token-worker-dispatch.test.ts` (new, focused Token one-effect contract suite).
- Modify `tests/provider-contract/domain-worker-planner.test.ts` (shared planner table and existing-domain regression coverage).
- Modify `tests/provider-contract/provider-worker-rpc.test.ts` (closed RPC/capability assertions).

**Validation**

- Run the new suite in isolation and together with all provider-contract tests.
- Existing Awaken, DAO, and NFT planner fixtures remain unchanged and green.
- Every negative case asserts zero signer and submit calls.
- No test fixture contains actual secrets, operator identity, live account addresses, or provider raw responses.

### Subtask T024: Prove duplicate-send and crash recovery across Token intents

**Purpose**

Demonstrate that concurrent sends, process interruption, journal recovery, and reconciliation never create a second signature or second on-chain effect for any Token stage.

**Steps**

1. Extend `tests/integration/domain-dispatch-exactly-once.test.ts` with approved Token intent fixtures using WP01 persistence and policy APIs.
2. Exercise at least one prerequisite stage and each distinct target-call shape: purchase, create, and proxy issue.
3. Dispatch 100 concurrent calls for the same approved `prepareId` and assert one durable claim, one signer call, one submit call, one txId, and one signed digest.
4. Assert the remaining concurrent calls return the existing durable outcome or `SEND_IN_PROGRESS`; none may create a second dispatch row or journal record.
5. Show that a later-stage failure never sends an earlier confirmed prerequisite again: create references confirmed purchase, and issue references confirmed create.
6. At the WP04 worker/signer boundary, verify coherent prerequisite-reference, cap/quote, contract-set, and immutable-payload drift fail before signing, including rebuilt canonical metadata/hash cases rather than outer-hash-only mutations.
7. Preserve the public send contract in integration helpers: send only `{ prepareId }`; never include operation, provider payload, contract, method, value, signed bytes, or credentials.
8. Extend `tests/failpoint/dispatch-crash-matrix.test.ts` for a representative Token prerequisite and target intent at every existing dispatch crash window.
9. Cover `after-claim`, `after-worker-prepare`, `after-signed-persistence`, `after-submit`, and `before-final-db-update` using the established matrix.
10. Restart the database/worker/journal between attempts and assert the same journaled txId/digest survives.
11. Treat integrity mismatch or unresolved submission as `UNKNOWN`, remove it from automated continuation, and prove no replacement Token intent is generated.
12. Assert the crash matrix reports exactly one business submission even when the node returns duplicate/already-known after restart.
13. Ensure no test triggers a live Token purchase and no test makes an external provider or chain request.

**Files**

- Modify `tests/integration/domain-dispatch-exactly-once.test.ts` (Token concurrency and prerequisite continuity).
- Modify `tests/failpoint/dispatch-crash-matrix.test.ts` (representative Token crash/restart cases).

**Validation**

- The 100-send test records `signCount === 1` and `submitCount === 1`.
- Every crash window recovers the same txId/signed digest and one business effect.
- Confirmed prerequisites remain durable and are never recreated by a later stage.
- `UNKNOWN` halts automation and does not trigger re-sign, re-submit with new bytes, or a higher-value substitute.
- Cross-row prerequisite authorization is intentionally owned by WP03 `TokenLifecycleService`: its production repository matrix must reject wrong owner, wallet, workflow, kind, `workflowStage`, confirmation status, and txId before invoking WP04. WP04 must not duplicate that lookup in the generic dispatch service.

## Definition of Done

- [ ] All five Token effect kinds are members of the exact, versioned worker dispatch operation set.
- [ ] Every Token intent maps to one fixed reviewed contract method and one typed parameter object.
- [ ] One intent causes at most one signing operation and at most one business broadcast effect.
- [ ] ELF approval, SEED purchase, SEED approval, Token create, and Token issue remain independent intents and approvals.
- [ ] Duplicate sends return the same durable result or `SEND_IN_PROGRESS` and produce zero duplicate on-chain effects.
- [ ] Crash recovery reuses the same encrypted journal bytes, txId, and signed digest without rebuilding or re-signing.
- [ ] Public Token send requests remain prepareId-only; no worker change widens the API contract.
- [ ] No generic provider-native dispatcher, provider helper write, raw transaction method, or arbitrary contract method is introduced.
- [ ] Signed bytes and wallet/provider secrets stay inside the worker's encrypted journal boundary and never enter RPC, logs, errors, fixtures, or tracked output.
- [ ] Approval amounts are exact or lower than the reviewed cap and bind the reviewed spender.
- [ ] `TOKEN_SEED_PURCHASE` fails closed unless its immutable quote and separately approved Token-cap bindings are present and valid.
- [ ] MainChain and tDVV chain restrictions are enforced per Token stage.
- [ ] Existing Transfer, contract-write, Awaken, DAO, NFT, CA routing, and worker journal behavior remain green.
- [ ] All owned provider-contract, integration, and failpoint tests pass deterministically without live funds or external network access.
- [ ] Typecheck, worker build, application build, lint, and secret scan pass.

Run the implementation workflow with this exact command:

```bash
spec-kitty agent action implement WP04 --agent codex
```

Recommended focused verification:

```bash
pnpm test -- tests/provider-contract/token-worker-dispatch.test.ts tests/provider-contract/domain-worker-planner.test.ts tests/provider-contract/provider-worker-rpc.test.ts
pnpm test -- tests/integration/domain-dispatch-exactly-once.test.ts tests/failpoint/dispatch-crash-matrix.test.ts
pnpm worker:build
pnpm lint
pnpm build
pnpm secret:scan
```

## Risks

- The pinned eForest high-level helpers perform hidden prerequisite or follow-up work; importing them into signing would violate one-effect-per-intent. Mitigate by using only reviewed low-level contract mapping and pure encoding utilities.
- Token issue requires nested ProxyAccount `ForwardCall` encoding. A superficially valid opaque byte string could target another method. Mitigate by constructing and decoding canonical `IssueInput` in tests and fixing both outer and inner methods.
- Contract or quote state may drift between read and send. Mitigate by binding the immutable provider snapshot, contract-set digest, quote identity/expiry, and payload hash, then failing closed instead of re-reading at sign time.
- Reusing a confirmed prerequisite could accidentally repeat value exposure. Mitigate with separate durable prepare IDs, same-workflow confirmed references, and tests that later-stage failure never dispatches an earlier stage.
- Crash recovery after node acceptance can look like a failed submission. Mitigate by replaying only identical journaled bytes, normalizing duplicate/already-known responses, and reconciling the original txId.
- Expanding the closed operation list can break worker health compatibility. Mitigate with exact ordered capability tests and startup/readiness failure for an outdated worker.
- Error handling or fixtures could leak signed bytes, local paths, provider output, or wallet identity. Mitigate with the existing safe-JSON parser, sanitized error catalog, synthetic fixtures, buffer wiping, and secret scan.
- Token purchase has real MainChain cost. This WP must never execute live writes; tests remain fully synthetic, and runtime purchase remains blocked until a separate operator-approved Token cap exists.

## Reviewer Guidance

Review the implementation as a security and durability boundary, not only as a mapping feature.

1. Trace each Token operation from immutable persisted metadata to the single returned contract call; verify there is no alternate high-level provider path.
2. Count signatures, journal records, submissions, and business effects in duplicate and crash tests; each count must stay at one per intent.
3. Confirm public send remains `{ prepareId }` only and that all richer worker fields originate from server-side persisted state.
4. Inspect `TOKEN_SEED_PURCHASE` for a hard quote/cap binding and confirm no code path invents approval or purchases before the separately approved Token cap.
5. Inspect both approval planners for exact amount, exact symbol, exact spender, and strict prerequisite/target staging.
6. Decode the Token issue ForwardCall and verify the outer proxy contract, inner MultiToken contract, inner `Issue` method, proxy hash, symbol, amount, recipient, and memo are all immutable and typed.
7. Search the diff for provider CLI/MCP calls, `buySeed`, `createToken`, `issueToken`, generic method dispatch, raw transaction APIs, backend save/sync calls, and network reads during prepare/submit; none should be present.
8. Search RPC types, logs, errors, fixtures, and snapshots for private keys, mnemonics, keystores, auth material, raw provider responses, raw/signed transactions, local paths, and real account identity.
9. Confirm existing journal and reconciliation semantics are reused rather than duplicated, and that `UNKNOWN` stops automation without destructive cleanup.
10. Run the focused commands above and ensure regressions for existing domain operations and CA routing remain green.

## Activity Log

- 2026-08-06T06:08:01Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-06T06:34:15Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for independent review
- 2026-08-06T06:35:48Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T06:49:44Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T06:57:06Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T07:17:00Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for independent review
- 2026-08-06T07:18:02Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T07:33:58Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T07:35:46Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T08:05:20Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review: cycle 3 adds real DispatchService/worker/journal-confirmed purchase and create prerequisite continuity, immutable no-replay evidence with workflowStage, and a coherent full fail-before-sign/submit Token tamper matrix; focused/full/coverage/typecheck/lint/build/provider/security/fresh PostgreSQL gates pass.
- 2026-08-06T08:06:10Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T08:19:55Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T08:22:47Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T08:39:03Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Cycle 4: coherent rebuilt-metadata prerequisite, proxy issuer, and recipient tamper cases now reach the common signer boundary and fail non-retriably before sign/submit; all focused, full, coverage, provider, security, docs, build, and fresh PostgreSQL release gates passed. Cross-row prerequisite resolution remains the explicit WP03 release blocker per architecture correction.
- 2026-08-06T08:40:00Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T08:56:49Z – user – shell_pid=82955 – Review passed in cycle 4 after closing the stale cycle-3 rejection: architecture commits b77423c/99aa1ad explicitly assign cross-row Token prerequisite authorization to downstream WP03 as a release blocker; d4e6b15 proves coherent rebuilt-metadata prerequisite/proxy-issuer/recipient integrity failures before sign/submit; WP04 one-effect dispatch, journal continuity, crash recovery, exact catalog/contract boundaries, and all focused/full/coverage/static/provider/security/docs/fresh PostgreSQL release gates pass.
