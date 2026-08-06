---
work_package_id: WP02
title: eForest Token quote and configuration adapter
dependencies:
- WP01
requirement_refs:
- FR-003
- FR-006
- FR-007
- FR-010
- C-002
- C-003
tracker_refs: []
planning_base_branch: codex/12-live-transaction-acceptance
merge_target_branch: codex/12-live-transaction-acceptance
branch_strategy: Planning artifacts for this mission were generated on codex/12-live-transaction-acceptance. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/12-live-transaction-acceptance unless the human explicitly redirects the landing branch.
subtasks:
- T007
- T008
- T009
- T010
- T011
- T012
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/adapters/eforest-adapter.ts
create_intent:
- tests/provider-contract/token-quote-provider.test.ts
execution_mode: code_change
model: ''
owned_files:
- src/adapters/eforest-adapter.ts
- src/adapters/eforest-runtime-sdk.ts
- src/config/domain-providers.ts
- src/config/provider-endpoints.ts
- scripts/provider-skill-entrypoints/eforest.ts
- scripts/build-provider-skills.mjs
- tests/unit/domain-provider-config.test.ts
- tests/provider-contract/token-quote-provider.test.ts
- tests/provider-contract/domain-provider-bundles.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# WP02: eForest Token quote and configuration adapter

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Implement the read-only eForest fungible-token SEED quote boundary and its explicit provider configuration, producing canonical, expiring, contract-set-bound quote data without exposing any signer, generic provider dispatcher, or provider-native response.

## Context

WP01 is the required foundation and owns the Token intent/value-object vocabulary and persistence invariants; inspect its delivered types before coding and adapt to them instead of duplicating them in this WP.

WP03 will consume this adapter to expose the curated quote and prepare APIs; WP04 separately owns worker-side transaction planning and dispatch.
WP06 will consume the configuration and bundle behavior in readiness and release gates.
Do not edit their owned files from this work package.

The pinned provider is `@eforest-finance/agent-skills@0.4.3`.
Its reviewed `fetchSeedInfo(apiUrl, symbol, "FT")` path is read-only, while its high-level `buySeed`, `createToken`, and `issueToken` paths can combine multiple effects and are forbidden here.

The normalized Token Seed Quote is governed by the mission data model:

- `symbol` is an uppercase bounded FT symbol matching the public contract.
- `tokenType` is fixed to `FT` and is never caller-selectable.
- Provider status is normalized to `AVAILABLE`, `AUCTION`, `REGISTERED`, or `UNKNOWN`.
- `priceSymbol` must equal the configured payment token, initially `ELF`.
- `priceAmount` is a positive canonical decimal string; do not pass through floating-point artifacts.
- `quoteId` is a non-secret stable digest/reference over immutable quote facts.
- `contractSetHash` is a non-secret digest of the reviewed provider/chain configuration.
- `quotedAt` and `expiresAt` use UTC ISO-8601 values and a bounded configured TTL.
- A quote is read-only evidence, not a reservation and not permission to spend.

Preserve the complete safety contract throughout this WP:

- One intent may lead to at most one signed and broadcast transaction.
- Every future send request remains `prepareId`-only.
- No raw provider dispatcher, provider-native payload, arbitrary contract method, or generic signer capability may be exposed.
- No secrets, credentials, private keys, wallet context, signed bytes, or credential-bearing URLs may enter logs, errors, quote DTOs, bundles, fixtures, or tracked files.
- No Token purchase may occur before the quote, worst-case fees, reserve, and a separate Token cap are explicitly approved.
- This WP performs no signing, approval, purchase, creation, issue, synchronization, or broadcast operation.

Start the implementation through the required action surface:

```bash
spec-kitty agent action implement WP02 --agent codex
```

Keep all modifications inside `owned_files`.
If an out-of-map change appears necessary, stop and report the dependency instead of editing another WP's surface.

### Subtask T007: Freeze the Token quote and configuration behavior with RED tests

**Purpose**

Define executable contracts for quote normalization, fail-closed configuration, and the curated provider bundle before production code changes.
The tests must prevent a convenient provider shortcut from weakening the mission safety boundary.

**Steps**

1. Create `tests/provider-contract/token-quote-provider.test.ts` as the focused provider contract suite.
   - Use injected SDK/fetch fixtures only; never contact the live eForest API in the automated suite.
   - Fix time with an injected clock so `quotedAt`, `expiresAt`, and quote digest behavior are deterministic.
   - Use non-secret synthetic symbols, endpoints, addresses, and provider payloads.
2. Add a happy-path fixture for an available FT symbol.
   - Require `tokenType: "FT"` on the provider request.
   - Verify exact symbol echo, normalized `AVAILABLE` status, canonical price fields, UTC timestamps, `quoteId`, and `contractSetHash`.
   - Verify repeated normalization of identical immutable facts yields the same digest values.
3. Add status mapping cases for provider statuses `0`, `1`, `2`, absent, and an unexpected value.
   - Map only reviewed known states to `AVAILABLE`, `AUCTION`, and `REGISTERED`.
   - Treat missing or unrecognized state as `UNKNOWN` or the stricter WP01 failure result.
   - Never reinterpret an unavailable symbol as purchasable.
4. Add malformed-response cases.
   - Cover missing/mismatched symbol, wrong token type, absent price, zero/negative/non-finite price, exponent notation, oversized fields, and non-object payloads.
   - Cover a payment symbol different from the configured payment token.
   - Cover provider `null`, timeout, HTTP failure, and circuit-open behavior.
   - Assert sanitized Gateway-owned errors rather than raw provider bodies.
5. Add quote identity and expiry cases.
   - Prove changes to symbol, price, status, provider endpoint identity, chain, contract address, or TTL-relevant timestamp invalidate the previous identity.
   - Prove object key order and URL trailing-slash normalization do not create accidental hash drift.
   - Assert `expiresAt` is strictly after `quotedAt` and never exceeds the configured TTL.
6. Extend `tests/unit/domain-provider-config.test.ts` with RED cases for Token lifecycle defaults and explicit enablement.
   - All Token writes are disabled by default on both `AELF` and `tDVV`.
   - Read-only quote configuration cannot implicitly enable a write path.
   - Missing endpoints/contracts, invalid chain suffixes, ambiguous/shared chain endpoints, and credential-bearing URLs fail closed.
   - The configured payment token remains the reviewed `ELF` value for this release.
7. Extend `tests/provider-contract/domain-provider-bundles.test.ts` with the exact new eForest read export.
   - Assert the export list exactly, not merely `toContain`.
   - Assert write helpers, signer helpers, MCP/CLI entrypoints, generic dispatchers, and secret-related symbols remain absent from exports and bundle source.
8. Run the targeted tests once before implementation and confirm they fail for the missing behavior rather than fixture or import mistakes.

**Files**

- Create `tests/provider-contract/token-quote-provider.test.ts` (approximately 180–260 lines).
- Modify `tests/unit/domain-provider-config.test.ts` (approximately 80–140 added lines).
- Modify `tests/provider-contract/domain-provider-bundles.test.ts` (approximately 30–60 added lines).

**Validation**

```bash
pnpm test -- tests/provider-contract/token-quote-provider.test.ts
pnpm test -- tests/unit/domain-provider-config.test.ts
pnpm test -- tests/provider-contract/domain-provider-bundles.test.ts
```

Record the expected RED assertions before moving to T008.
Do not weaken them to accommodate provider-native behavior.

### Subtask T008: Add fail-closed Token provider and endpoint configuration

**Purpose**

Represent the reviewed eForest Token lifecycle endpoints, chain boundary, contract set, quote TTL, and write-disable defaults as typed configuration.
Configuration must make an unavailable or ambiguous setup explicit rather than silently selecting provider defaults.

**Steps**

1. Extend `src/config/domain-providers.ts` without coupling Token readiness to unrelated NFT write readiness.
   - Preserve existing Awaken, TomorrowDAO, and eForest NFT behavior.
   - Add a dedicated typed Token lifecycle configuration beneath the eForest provider boundary, following existing `EFOREST_*` naming conventions.
   - Keep quote/read enablement distinct from AELF and tDVV write enablement.
2. Model the exact reviewed contract roles needed downstream.
   - Include the AELF payment Token contract and SymbolRegister contract for allowance/purchase planning.
   - Include the AELF TokenAdapter contract for creation planning.
   - Include the reviewed proxy contract for the applicable AELF/tDVV issue flow.
   - Do not add a free-form contract map or caller-provided contract address.
3. Enforce the mission chain boundary.
   - SEED purchase and creation prerequisites are AELF-only.
   - Intended initial issue may target the reviewed `tDVV` configuration.
   - Ordinary provider defaults must not make AELF writes active.
   - A chain-specific address with a mismatched explicit suffix is rejected.
4. Add the quote policy fields required by WP03.
   - Reuse the bounded positive quote TTL mechanism.
   - Fix or strictly validate `tokenType` as `FT`.
   - Fix or strictly validate the configured SEED payment symbol as `ELF` for this release.
   - Expose no static default Token spending cap; the separate cap belongs to operator approval and begins unapproved.
5. Extend `src/config/provider-endpoints.ts` only where needed to produce strict chain-specific endpoint identity.
   - Continue requiring absolute HTTP(S) URLs without credentials, query strings, or fragments.
   - Preserve distinct ordinary AELF and tDVV RPC routing.
   - Canonicalize endpoint values before they contribute to readiness or `contractSetHash`.
   - Do not include raw endpoint values in public quote output or error details.
6. Produce a deterministic, sanitized configuration snapshot/digest input for the adapter.
   - Include only reviewed non-secret facts that affect execution: chain IDs, normalized endpoint identity, exact contract roles/addresses, payment symbol, token type, and relevant version/config markers.
   - Sort keys deterministically and use the repository's existing digest conventions where WP01 provides them.
   - Never hash secrets as a substitute for redaction; secrets must be rejected or excluded before hashing.
7. Aggregate validation errors consistently with the existing loader.
   - A disabled configuration remains loadable with safe defaults.
   - Enabling any Token write path without its complete exact contract set fails startup/config loading.
   - Quote-only operation may be enabled without granting signer or write capability.
8. Make the T007 configuration tests pass without changing unrelated runtime composition files.

**Files**

- Modify `src/config/domain-providers.ts` (approximately 100–180 added/changed lines).
- Modify `src/config/provider-endpoints.ts` (approximately 30–80 added/changed lines).
- Modify `tests/unit/domain-provider-config.test.ts` (test-first changes from T007).

**Validation**

```bash
pnpm test -- tests/unit/domain-provider-config.test.ts
pnpm test -- tests/integration/runtime-composition.test.ts
pnpm exec tsc --noEmit
```

The existing default configuration snapshot must remain write-disabled.
No test may require a real credential, wallet, or public endpoint.

### Subtask T009: Curate the official eForest quote export and harden its bundle

**Purpose**

Expose only the reviewed read-only SEED information function from the pinned eForest package while keeping signer, wallet, write, MCP, and generic dispatch code out of the Gateway bundle.

**Steps**

1. Update `scripts/provider-skill-entrypoints/eforest.ts` with one narrowly named quote export.
   - Source it from the pinned package's reviewed `fetchSeedInfo` implementation.
   - Alias it to a Gateway-curated name if needed so callers cannot mistake it for a purchase operation.
   - Retain the existing readonly network config, schema, and schema validator exports.
2. Do not export any high-level Token write workflow.
   - Explicitly exclude `buySeed`, `createToken`, `issueToken`, sync/save helpers, auth helpers, CLI handlers, MCP servers, and forest skill dispatch.
   - Do not export a generic HTTP client or arbitrary provider method lookup.
3. Extend the eForest plugin in `scripts/build-provider-skills.mjs` only as necessary for the quote import graph.
   - Prevent the package's signer context, wallet context, private-key resolution, and contract send modules from entering the bundle.
   - Replace an unavoidable transitive helper with a minimal read-only virtual module only when the imported quote code requires it.
   - Any virtual module must fail closed for unsupported capabilities.
4. Preserve deterministic and atomic bundle publication.
   - Keep the current staging-directory then rename flow.
   - Do not add runtime downloads, shell execution, or environment-file loading.
   - Keep the target Node-compatible and ESM as currently configured.
5. Tighten `tests/provider-contract/domain-provider-bundles.test.ts`.
   - Require the exact eForest exports after the new quote function is added.
   - Scan emitted source for purchase/create/issue, signing, auth, private-key, wallet-context, generic dispatcher, MCP, and send symbols.
   - Import the built module and verify the quote export is a function without invoking a live endpoint.
6. Confirm the pinned package remains exactly version `0.4.3`.
   - Do not edit `package.json` or the lockfile in this WP.
   - If the installed package shape differs, stop and report drift rather than widening the bundle.

**Files**

- Modify `scripts/provider-skill-entrypoints/eforest.ts` (approximately 5–15 lines total).
- Modify `scripts/build-provider-skills.mjs` (approximately 20–70 added/changed lines).
- Modify `tests/provider-contract/domain-provider-bundles.test.ts` (test-first changes from T007).

**Validation**

```bash
node scripts/build-provider-skills.mjs
pnpm test -- tests/provider-contract/domain-provider-bundles.test.ts
pnpm test -- tests/provider-contract/built-runtime-provider-smoke.test.ts
pnpm audit:dependencies
```

Inspect `Object.keys()` of the emitted eForest module through the test.
There must be no callable purchase, send, signer, wallet, or generic dispatch surface.

### Subtask T010: Implement the read-only eForest SEED quote runtime

**Purpose**

Call the curated official bundle through a bounded runtime interface and convert provider failures into the adapter's sanitized, fail-closed error path.

**Steps**

1. Extend `EforestReadSdk` in `src/adapters/eforest-adapter.ts` with one explicit SEED quote read method.
   - The method accepts only the normalized API base URL, symbol, and fixed `FT` token type required by the provider.
   - It returns `unknown` across the provider boundary so Gateway validation remains authoritative.
   - It exposes no method name, arbitrary arguments, signer context, or provider execution object.
2. Extend `EforestRuntimeSdk` in `src/adapters/eforest-runtime-sdk.ts` to implement that method.
   - Load the curated built eForest module lazily and cache the validated module promise.
   - Verify the exact quote function exists before first use.
   - Resolve the compiled and repository build locations consistently with existing provider adapters.
3. Invoke the provider quote with `tokenType: "FT"` every time.
   - Do not accept token type from the HTTP caller or environment.
   - Do not call `buySeed(..., dryRun)` as a quote substitute.
   - Do not call provider auth, wallet, signer, CMS write, sync, or contract-send functions.
4. Preserve timeout and cancellation behavior.
   - Route execution through the existing `DomainProviderExecutor` boundary in the adapter.
   - Check the abort signal before and after the provider call.
   - Do not add an unbounded retry loop; a timeout or null response fails closed.
5. Handle provider error behavior deliberately.
   - The pinned helper may return `null` after an HTTP failure; treat it as unavailable/malformed, never as an available free quote.
   - Do not include the raw Axios response, URL query, stack with local paths, or provider body in the public error.
   - Preserve Trace ID behavior supplied by the existing executor/error mapping.
6. Keep existing NFT read methods behavior-compatible.
   - Their injected test SDKs must only need an added quote stub where TypeScript requires it.
   - Avoid changing listing, NFT price quote, allowance, or offer normalization semantics.
7. Make the runtime-focused T007 tests pass with injected provider modules or SDK fixtures.

**Files**

- Modify `src/adapters/eforest-runtime-sdk.ts` (approximately 60–120 added/changed lines).
- Modify `src/adapters/eforest-adapter.ts` (interface addition only in this subtask).
- Modify `tests/provider-contract/token-quote-provider.test.ts` (runtime fixtures and assertions).

**Validation**

```bash
pnpm test -- tests/provider-contract/token-quote-provider.test.ts
pnpm test -- tests/provider-contract/domain-read-providers.test.ts
pnpm test -- tests/security/domain-provider-boundary.test.ts
```

The quote path must remain read-only under success, timeout, malformed payload, and provider failure cases.

### Subtask T011: Normalize and bind the Token Seed Quote in the Gateway adapter

**Purpose**

Turn the untrusted provider result into the exact Gateway-owned Token Seed Quote used by later immutable prepare logic, with deterministic identity and no raw payload leakage.

**Steps**

1. Add a dedicated `getTokenSeedQuote` operation to `EforestAdapter`.
   - Use the WP01 Token quote type/value object when available.
   - Keep the method separate from NFT `getPriceQuote`; do not overload one operation with incompatible semantics.
   - Validate input against the provider-verified `^[A-Z]{1,10}$` contract before provider I/O.
2. Normalize the provider response defensively.
   - Require a record and exact requested symbol.
   - Normalize provider status according to the reviewed `0/1/2/unknown` mapping.
   - Require a positive canonical decimal amount for a purchasable quote.
   - Require the configured payment symbol and reject a mismatch.
   - Never infer availability from price alone.
3. Follow the WP01 contract for non-purchasable results.
   - Preserve `AUCTION`, `REGISTERED`, or `UNKNOWN` without inventing a price or owner.
   - If WP01 models incomplete quote data as an error, fail closed with the repository's sanitized provider error.
   - Do not expose provider `owner`, `seedSymbol`, raw status codes, or arbitrary extra keys unless the dependency contract explicitly requires a bounded field.
4. Bind time deterministically.
   - Generate `quotedAt` from an injected clock.
   - Compute `expiresAt` using the configured bounded TTL.
   - Reject impossible timestamps and avoid extending provider freshness beyond the Gateway TTL.
5. Compute the non-secret `contractSetHash`.
   - Consume the sanitized deterministic configuration snapshot from T008.
   - Bind exact chain IDs, reviewed contract roles, normalized endpoint identity, payment symbol, token type, and provider package/config marker.
   - Use stable serialization and the repository's standard cryptographic digest representation.
6. Compute `quoteId` from immutable normalized quote facts.
   - Bind at least symbol, token type, status, canonical price, contract set hash, quoted time, and expiry.
   - Do not include a secret, wallet ID, owner identity, raw provider response, or local path.
   - The same facts must produce the same ID; any execution-relevant drift must produce a different ID.
7. Pass only the normalized DTO/value object to callers.
   - Strip unknown provider fields.
   - Freeze/copy data as needed so the caller cannot mutate a cached provider object into a different approved quote.
   - Ensure errors use bounded messages and preserve the existing Trace ID mechanism.
8. Make all status, malformed-payload, digest, and expiry cases from T007 green.

**Files**

- Modify `src/adapters/eforest-adapter.ts` (approximately 100–180 added/changed lines).
- Modify `src/adapters/eforest-runtime-sdk.ts` (clock/runtime support from T010).
- Modify `tests/provider-contract/token-quote-provider.test.ts` (normalization contract).

**Validation**

```bash
pnpm test -- tests/provider-contract/token-quote-provider.test.ts
pnpm test -- tests/provider-contract/domain-read-providers.test.ts
pnpm exec tsc --noEmit
```

Review the returned object key-by-key against `data-model.md`.
No unreviewed provider field may cross the adapter boundary.

### Subtask T012: Prove the read-only safety boundary and complete self-review

**Purpose**

Demonstrate that the completed WP can support later prepare logic without purchasing a Token, widening the agent capability surface, weakening default configuration, or leaking sensitive data.

**Steps**

1. Complete the provider contract matrix.
   - Verify success, unavailable symbol, auction, registered symbol, unknown status, malformed quote, stale quote, timeout, and circuit-open outcomes.
   - Verify all comparisons use canonical strings or `BigInt`-safe logic rather than lossy floating point.
   - Verify duplicate quote reads remain read-only and create zero transaction effects.
2. Prove the provider bundle boundary.
   - Build from a clean `dist/provider-skills` output through the repository script.
   - Assert exact exports and scan the output for forbidden write/signer/auth/generic-dispatch symbols.
   - Confirm no runtime import reaches MCP server, CLI, wallet-context, signer-context, private-key helper, or high-level Token workflow code.
3. Prove configuration fail-closed behavior.
   - Defaults leave every Token write disabled.
   - Quote-only configuration does not satisfy write readiness.
   - Partial AELF or tDVV contract configuration cannot enable writes.
   - AELF purchase/create and tDVV issue chain roles cannot be silently swapped.
4. Search the owned diff for prohibited material.
   - No secret, token, credential, private key, mnemonic, keystore, signed transaction, raw provider response, or local machine path.
   - No raw provider dispatcher, arbitrary method name, generic contract payload, or direct broadcast API.
   - No code that purchases SEED or assumes a default Token cap.
5. Reconfirm integration ownership.
   - Do not register HTTP routes or change `src/app.ts`; WP03 owns composition.
   - Do not implement worker planning/signing/broadcast; WP04 owns one-effect dispatch.
   - Do not implement live budget approval; WP05 owns the separately approved Token cap.
   - Leave clear exported typed seams for those dependent WPs.
6. Run formatting/lint, type-check, targeted tests, build, dependency audit, and security regression.
7. Review the final diff and ensure only frontmatter `owned_files` were modified.
8. Create at least one implementation commit for WP02 using the repository's git-cz plus Emoji convention.
   - Use an English commit message.
   - Do not push or merge as part of this work package.

**Files**

- Review all nine `owned_files`; no additional path may be changed.
- No new file beyond `tests/provider-contract/token-quote-provider.test.ts` is expected.

**Validation**

```bash
pnpm test -- tests/provider-contract/token-quote-provider.test.ts tests/provider-contract/domain-provider-bundles.test.ts tests/unit/domain-provider-config.test.ts
pnpm test -- tests/provider-contract/domain-read-providers.test.ts tests/security/domain-provider-boundary.test.ts
pnpm build
pnpm lint
pnpm audit:dependencies
pnpm test:security
git diff --check
git status --short
```

If a full gate fails because another WP has not landed, capture the exact dependency failure.
Do not bypass, delete, skip, or relax a safety assertion.

## Definition of Done

- [ ] `spec-kitty agent action implement WP02 --agent codex` was used to start the implementation.
- [ ] The `node-norris` profile was loaded before implementation work.
- [ ] All six subtasks T007–T012 are complete within the declared ownership map.
- [ ] The new Token quote provider contract test exists and was authored RED before production changes.
- [ ] The adapter exposes one curated read-only FT SEED quote operation with bounded typed input.
- [ ] `tokenType` is fixed to `FT`; callers cannot select a broader provider mode.
- [ ] Quote status, price, timestamps, `quoteId`, and `contractSetHash` follow WP01 and the mission data model.
- [ ] Available quotes require a positive canonical price in configured `ELF`; malformed or unstable responses fail closed.
- [ ] Quote freshness is bounded by the configured TTL and an injected deterministic clock is testable.
- [ ] Configuration defaults leave all Token write paths disabled on AELF and tDVV.
- [ ] Enabling Token writes requires the complete exact chain-specific contract set.
- [ ] AELF purchase/create and tDVV issue boundaries cannot be silently crossed.
- [ ] No default or implicit Token spending cap exists; purchase remains blocked until a separate cap is approved.
- [ ] The eForest bundle exports only the exact reviewed read/schema/config functions.
- [ ] No high-level purchase/create/issue, signer, wallet, auth, MCP, CLI, or generic dispatcher capability is bundled or exported.
- [ ] No provider-native response or unknown key escapes the Gateway adapter.
- [ ] No secret, credential, private key, wallet context, signed bytes, or local path appears in code, tests, errors, logs, or bundle output.
- [ ] This WP signs and broadcasts zero transactions and performs zero SEED purchases.
- [ ] The one-signed/broadcast-transaction-per-intent invariant remains intact for downstream work.
- [ ] Downstream send contracts remain `prepareId`-only; this WP adds no send surface.
- [ ] Targeted provider/config/bundle/security tests, build, lint, type-check, and dependency audit pass.
- [ ] The final diff changes only declared `owned_files`.
- [ ] At least one English git-cz + Emoji implementation commit exists for WP02; nothing was pushed or merged.

## Risks

- The pinned provider quote helper catches HTTP errors and returns `null`; treating `null` as an available quote could authorize an unsafe path.
  Mitigation: contract-test null, timeout, and malformed payloads and fail closed.
- Importing `fetchSeedInfo` can pull signer or wallet modules through static imports in the provider package.
  Mitigation: exact export tests, emitted-source scans, and narrowly scoped build aliases.
- Provider numeric prices can carry floating-point artifacts or lose precision.
  Mitigation: canonical decimal validation, safe conversion rules, and adversarial precision tests.
- Contract or endpoint drift can make a once-reviewed quote unsafe for prepare.
  Mitigation: deterministic `contractSetHash` and quote invalidation on every execution-relevant change.
- Extending the existing eForest configuration can accidentally couple Token readiness to NFT readiness.
  Mitigation: separate typed Token lifecycle fields while preserving existing NFT regression tests.
- A convenient dry-run helper may internally traverse purchase/signing code.
  Mitigation: use the dedicated read-only seed-info function only; never call `buySeed` for quote discovery.
- Error objects or bundle source can reveal credentials, local paths, or provider payloads.
  Mitigation: sanitized bounded errors, synthetic fixtures, forbidden-symbol scans, and security tests.
- A future implementer may infer that a valid quote authorizes spending.
  Mitigation: encode and review the explicit rule that a quote is not a reservation, approval, or cap.

## Reviewer Guidance

Review this WP as a security boundary, not only as a data-mapping change.

Focus first on the emitted eForest bundle.
Its exact exports must contain the curated quote read plus the pre-existing readonly config/schema functions and nothing capable of signing, authenticating, dispatching, purchasing, creating, issuing, or synchronizing.

Then inspect the adapter's normalization and digest inputs.
Confirm every public field is Gateway-owned, bounded, deterministic, and free of raw provider data.
Confirm an available quote cannot be produced from `null`, missing status, a mismatched symbol, a non-ELF payment token, a malformed price, or stale configuration.

Inspect configuration defaults and partial-enable cases.
All writes must remain disabled by default, AELF and tDVV roles must be explicit, and quote availability must not imply write readiness or a Token budget approval.

Verify ownership boundaries.
This WP must not add routes, send schemas, worker dispatch, signing, broadcast, approval bypasses, live budget execution, or documentation outside its nine owned files.

Finally, demand explicit evidence for the mission safety contract:

- one signed/broadcast transaction per intent remains the downstream maximum;
- every send request remains `prepareId`-only;
- no raw provider dispatcher exists;
- no secrets or signed bytes cross the boundary;
- no Token purchase can happen before a separately approved cap;
- this WP itself produces zero on-chain effects.

Reject the WP if the implementation widens provider capability for convenience, relies on floating-point cap comparisons, leaks provider-native data, silently falls back on provider defaults, or relaxes a RED test to match unsafe behavior.

## Activity Log

- 2026-08-06T06:07:42Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-06T06:41:21Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for independent review
- 2026-08-06T06:44:50Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T06:58:24Z – user – shell_pid=82955 – Review passed: read-only FT quote normalization, fail-closed chain config, exact curated bundle exports, timeout/circuit handling, no Token cap or secret leakage; focused gates pass, with build/type failures attributed to pending WP04 dispatch integration outside WP02
- 2026-08-06T07:04:10Z – user – shell_pid=82955 – Live provider symbol contract mismatch discovered after approval
- 2026-08-06T07:05:35Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T07:12:15Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Cycle 2 ready: aligned eForest FT symbols to ^[A-Z]{1,10}$ with 1/10-letter positive and pre-SDK digit/11-letter negative tests; focused provider/config/security gates pass. Global typecheck/build remains blocked only by WP04-owned dispatch integration errors.
- 2026-08-06T07:14:06Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T07:28:01Z – user – shell_pid=82955 – Review passed with artifact override: cycle 2 commit fb26ef0 resolves review-cycle-1 by enforcing the live eForest FT symbol contract ^[A-Z]{1,10}$ before SDK access; deletion testing fails on the pre-fix code, focused provider/config/bundle/security gates pass, no Token cap or write capability was added, and the only remaining global compiler diagnostics are the recorded WP04 dispatch dependency
