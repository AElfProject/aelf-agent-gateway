---
affected_files: []
cycle_number: 2
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T11:42:45Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 2

## Verdict: REJECTED

Cycle-2 implementation reviewed at commit `8f4c8ee`. The cap authority, privacy projection, write inventory, immutable replay material, strict send schemas, catalog, and real WP04 concurrency/crash harness are materially improved, but the production prerequisite boundary and one required approval-fallback proof remain incomplete. Approval is blocked until every item below is resolved.

## Blocking findings

### 1. [P0] Create and issue send bypass the required send-time production chain resolver

`resolveConfirmedSeed` and `resolveConfirmedCreate` are called only during prepare (`src/services/token-lifecycle-service.ts:476-490`, `src/services/token-lifecycle-service.ts:704-719`). The send-time `revalidateIntentPrerequisites()` path (`src/services/token-lifecycle-service.ts:978-1065`) checks persisted prerequisite rows and copied payload evidence, but never calls either production resolver again before `sender.dispatch()` at lines 935-940.

The new real-WP04 test makes this gap observable rather than covering it: `openRuntime()` injects `unusedChainReader` (`tests/integration/token-dispatch-exactly-once.test.ts:393-413`), whose methods all throw and which has no resolver methods (`tests/integration/token-dispatch-exactly-once.test.ts:891-901`). Nevertheless, the focused create case passes and signs/submits under 100 concurrent sends. An independent run of:

```text
pnpm exec vitest run tests/integration/token-dispatch-exactly-once.test.ts -t "signs and submits one create effect"
```

was GREEN. This proves a create send can cross the WP04 claim/signer boundary without fresh production chain authorization, contrary to T016 step 3 and the cycle-2 acceptance requirement.

Required remediation:

- Re-run the appropriate production resolver immediately before claim for `TOKEN_SEED_APPROVE`/`TOKEN_CREATE` and `TOKEN_ISSUE`, binding the fresh result to the persisted prerequisite txId, owner/wallet/workflow, symbol, contract state, and immutable payload evidence.
- Fail before `sender.dispatch()` on resolver absence, error, or drift; preserve sanitized stable errors.
- Extend the real DispatchService/worker/journal/repository suite so create and issue cannot send with an absent/failing resolver, and prove resolver drift yields zero dispatch row, signature, or submission.

### 2. [P0] The concrete create resolver accepts an unrelated transaction and rejects a production-shaped proxy hash

`readConfirmedTransaction()` validates only chain, returned txId, status, from, and to (`src/adapters/domain-chain-read-adapter.ts:522-548`). `resolveConfirmedCreate()` then trusts current tDVV views (`src/adapters/domain-chain-read-adapter.ts:152-205`) without proving the AELF transaction was the immutable `CreateToken` effect for the requested symbol/intent.

Independent adversarial reproduction supplied a confirmed transaction whose txId, owner, and TokenAdapter target all matched, but whose raw transaction method was `UnrelatedMethod`; `resolveConfirmedCreate()` accepted it and returned a valid resolution. The existing “wrong tx” test only changes the node response txId, so it does not exercise a real unrelated transaction whose returned txId matches the queried ID.

The proxy hash decoder is also not production-shaped. `readHashText()` accepts only a direct 64-hex string or `{ value: <64-hex string> }` (`src/adapters/domain-chain-read-adapter.ts:710-719`). AELF protobuf `Hash` values can arrive as `{ value: Buffer/Uint8Array }`; the pinned eForest runtime explicitly handles that form. An independent reproduction with `{ proxyAccountHash: { value: Buffer.from(hex, "hex") } }` failed at `readHashText()`. The provider test supplies only a string (`tests/provider-contract/token-chain-prerequisite-provider.test.ts:274-275`), so the default production issue path is not proven usable.

Required remediation:

- Bind create resolution to the exact reviewed `CreateToken` transaction, including method and immutable symbol/input evidence available from the node result or another typed chain proof; an unrelated matching-owner transaction to TokenAdapter must fail.
- Normalize the actual official provider response shapes for `Hash` (including bytes) without exposing raw provider data, and verify the exact `GetProxyAccountByProxyAccountAddress` input shape against the production contract boundary.
- Add production-shaped provider-contract cases for unrelated matching tx, wrong method/input, protobuf byte hash, malformed byte length, and proxy/token state mismatch.

### 3. [P1] No Token test proves NyxID failure cannot downgrade to local approval

The required real-WP04 suite covers 100 concurrency, `SEND_IN_PROGRESS`, terminal replay, dispatch/worker crash boundaries, `UNKNOWN`, and Mobile-channel rejection. However, its only fallback-labelled case mutates an already approved local row to `MOBILE` (`tests/integration/token-dispatch-exactly-once.test.ts:289-318`); it does not construct a NyxID approval runtime or force NyxID delivery/refresh failure. The Token production-composition test explicitly selects `LOCAL` (`tests/integration/runtime-composition.test.ts:146-160`). Therefore the required “NyxID failure never falls back to local” behavior remains unproved at the Token send boundary.

Required remediation:

- Add a Token HTTP/send integration using the real approval runtime plus DispatchService/repositories where NyxID delivery or send-time refresh fails.
- Assert no local approval event/decision is fabricated, no provider selection changes, and claim/sign/submit/broadcast counts remain zero.

## Subtask verdicts

- T013 — **PASS**: seven exact HTTP operations; all send bodies are strict `prepareId`-only.
- T014 — **PASS**: external exact-0600 cap authority is deny-by-default, reread, owner/wallet/quote/contract/cap bound, and has no public administration route.
- T015 — **FAIL**: create transaction proof and production proxy hash normalization are incomplete.
- T016 — **FAIL**: send does not re-run the production prerequisite resolver before WP04 claim.
- T017 — **FAIL**: no Token-specific NyxID-to-local non-fallback proof.
- T018 — **PASS for WP03-owned surfaces**: exact seven Token operations / 72 total, authoritative 37-route write inventory, no generic/native/raw Token dispatcher, and no WP03-owned gate failure.

## Verified cycle-2 behavior

- Public prepare DTO/preview and Token audit metadata use allowlists and omit wallet ID, addresses, owner, issuer, recipient, and proxy identity. Resolver failures are mapped to identity-free stable errors; Token code adds no request/error logging.
- Purchase send revalidates the complete external cap, and global plus Token AELF/tDVV write readiness fails before dispatch.
- Purchase/create/issue replay comparisons include the previously omitted fee, reserve, prerequisite count, budget expiry, burnability, external information, and memo.
- The real exactly-once suite uses production `DispatchService`, SQLite repositories, WP04 worker planner, and encrypted journal; its maps are effect counters, not deduplication authorities.
- Cycle-2 commit files are all within the expanded WP03 `owned_files`; spec, plan, and contracts are untouched.

## Gate evidence

- Focused WP03 contract/integration/provider/unit: **9 files, 174 passed**.
- Typecheck, lint, build: **PASS**.
- Provider: **20 files, 371 passed, 1 skipped**; compiled provider runtime smoke: **PASS**.
- Security/secret scan: **PASS**; 64 security tests plus 2 focused secret tests passed, 6 skipped.
- Catalog: **PASS**, exactly 72 required operation IDs and no forbidden generic/native/raw operation.
- Fresh isolated PostgreSQL 16.14: **4 files, 35 passed**, including 1,000 approval rows with 0 duplicates and 0 unauthorized claims.
- Full suite: **117 files / 1556 tests passed**, with exactly four known downstream stale WP06/WP07 catalog/docs/readiness fixtures failing. No WP03-owned test failed.
- Full coverage is blocked by the same four downstream fixtures; the focused coverage run executed all 174 tests but is not a valid global-threshold substitute.
- `docs:api:check`: expected downstream WP07 README catalog synchronization failure.

## WP anti-pattern checklist

1. Dead code — **PASS**: every new cycle-2 production module has a live production call site.
2. Synthetic-fixture test — **FAIL**: send-time resolver behavior stays green with `unusedChainReader`, and provider tests use a string-only proxy hash plus a txId-mismatch surrogate instead of production-shaped wrong-transaction evidence.
3. Silent empty return — **PASS**: reviewed empty returns are explicit deny/not-found/search-termination behavior; no new error is silently swallowed into success.
4. FR coverage — **FAIL**: send-time chain re-resolution, exact create-transaction proof, protobuf proxy hash, and NyxID non-fallback lack valid acceptance coverage.
5. Frozen surface — **PASS**: no WP03 implementation commit modifies mission spec, plan, or contracts.
6. Locked decision — **PASS**: no generic provider/native/raw dispatcher, mutable send body, implicit allowance effect, or public cap administration surface was introduced.
7. Shared-file ownership — **PASS**: `0b11a62` plus `8f4c8ee` modify only the expanded WP03-owned implementation/test set; the four stale downstream fixtures remain WP06/WP07 responsibilities.
8. Production fragility — **PASS**: new fail-loud paths are bounded and mapped; no bare transient-race rethrow was introduced.

## Downstream impact

WP06 and WP07 depend on WP03 and must rebase after the next correction. Their four known stale catalog/docs/readiness fixtures are not a reason to edit non-owned files in WP03 and were not used as rejection findings.
