---
affected_files: []
cycle_number: 3
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T12:45:14Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 3

## Verdict: REJECTED

Cycle-3 implementation was independently reviewed at WP03 commit `6a851e7` (lane HEAD `8104c36`). Fresh prerequisite resolution, fail-before-dispatch ordering, CreateToken transaction decoding, Hash byte normalization, NyxID non-fallback, exactly-once dispatch, redaction, and route scope are materially improved. Approval remains blocked because the production ProxyAccount read path uses a non-encodable Address input and rejects the official address output shape; the new green provider test codifies the fake shape instead of exercising the real provider boundary.

## Blocking finding

### 1. [P0] The real issue resolver cannot query the owned proxy account from production-shaped AELF values

`resolveConfirmedCreate()` compares the current side-chain token owner with `input.ownerTdvv` using raw string equality (`src/adapters/domain-chain-read-adapter.ts:221-225`) and calls `GetProxyAccountByProxyAccountAddress` with `{ address: proxyIssuer }` (`src/adapters/domain-chain-read-adapter.ts:238-245`). Both assumptions conflict with the pinned production runtimes:

- `TokenLifecycleService.resolveWriteContext()` always formats `ownerTdvv` as `ELF_<base>_tDVV` (`src/services/token-lifecycle-service.ts:1458-1468`), while the pinned `aelf-sdk` Address output transformer returns an unsuffixed base58 address. An independently executed transformer reproduction returned the base address with `hasChainSuffix: false`; therefore a valid real `GetTokenInfo.owner` is rejected before the proxy lookup.
- The pinned `@eforest-finance/agent-skills@0.4.3` runtime invokes `GetProxyAccountByProxyAccountAddress` with the bare proxy issuer Address (`node_modules/@eforest-finance/agent-skills/src/core/issue.ts:147-153`). The contract input is protobuf `Address { value: bytes }`, not a message with an `address` field. An independent `aelf-sdk` encoding reproduction showed `Address.fromObject({ address: base58 })` encodes to **0 bytes**, whereas `{ value: <32 bytes> }` encodes to 34 bytes. The current default production call therefore queries an empty Address and cannot reliably return the proxy hash.

The cycle-3 provider test does not catch either defect. Its fake contract-view provider returns a suffixed owner (`tests/provider-contract/token-chain-prerequisite-provider.test.ts:500-510`) and records params without passing them through the official SDK/protobuf serializer. It then asserts the incorrect `{ address: proxyIssuer }` object as the “exact view input” (`tests/provider-contract/token-chain-prerequisite-provider.test.ts:249-273`). The Hash normalizer itself correctly accepts direct/wrapped `Buffer` and `Uint8Array` values of exactly 32 bytes, but the real execution path cannot reach that response with the current Address input.

Required remediation:

- Canonically compare AELF addresses across base and chain-suffixed forms for current token owner/issuer bindings.
- Encode the proxy lookup argument as the actual `Address` protobuf shape accepted by the official contract-view boundary (or adjust the typed boundary to pass the official bare Address without fabricating an `address` field).
- Replace the recording-only happy-path fixture with a provider-contract case that passes an unsuffixed base58 `GetTokenInfo.owner` and the lookup argument through the real `OfficialAelfNodeContractViewProvider`/`aelf-sdk` encoding path. Keep the production-shaped `{ value: Buffer/Uint8Array }` 32-byte Hash response and malformed-length negatives.
- Prove the corrected production-composed issue prepare/send path reaches the proxy read and still yields zero claim/sign/submit for wrong owner, malformed Address/Hash, method/input mismatch, or state drift.

## Requested focus verdicts

- Fresh send-time resolver for `TOKEN_SEED_APPROVE`, `TOKEN_CREATE`, and `TOKEN_ISSUE` before WP04 claim — **PASS**. Resolver absence, error, and evidence drift fail before `sender.dispatch()`; the real WP04 repository remains without a dispatch row and worker prepare/submit counts stay zero.
- Exact CreateToken method, immutable protobuf input, symbol, current state, and 32-byte Hash normalization — **FAIL**. Method/input/symbol and Hash-length checks pass in isolation, but the actual Address/provider boundary rejects valid production values and encodes the proxy lookup as empty.
- Real NyxID delivery/refresh failure without local fallback — **PASS**. The HTTP/runtime test preserves `provider/channel = NYXID`, creates no LOCAL approval event, and records no dispatch/worker prepare/submit.
- Real entry assembly, exactly-once, redaction, scope — **PASS**. Production app composes `DomainChainReadAdapter` into `TokenLifecycleService`; send stays prepareId-only; 100-way dispatch tests use real WP04 repositories/worker/journal; security and catalog gates pass.
- Test authenticity — **FAIL** for the issue provider path. The new fake returns suffixed addresses and bypasses the official Address serializer, so its green result would not survive production-shaped provider behavior.

## Subtask verdicts

- T013 — **PASS**
- T014 — **PASS**
- T015 — **FAIL**: production create/token/proxy resolution is not usable with official Address shapes.
- T016 — **PASS** for resolver-before-claim and exactly-once ordering; issue cannot be accepted overall while T015's production resolver is invalid.
- T017 — **PASS**: real NyxID delivery/refresh failure does not downgrade to local and dispatch remains zero.
- T018 — **PASS** for catalog/scope/redaction gates; provider-path test authenticity remains blocked under T015.

## Gate evidence

- Official focused WP03 set: **9 files, 211 passed**.
- Full provider-contract suite: **20 files, 396 passed, 1 skipped**.
- Build, lint/typecheck, provider runtime smoke: **PASS**.
- Security/secret scan: **PASS**; 64 security tests plus 2 focused secret tests passed, 6 skipped.
- Catalog verification: **PASS**, exactly 72 required operation IDs.
- Independent AELF Address reproductions: `{ address: base58 }` encoded to 0 bytes; official Address output normalized to unsuffixed base58.

## WP anti-pattern checklist

1. Dead code — **PASS**: new WP03 production surfaces have live production callers.
2. Synthetic-fixture test — **FAIL**: the proxy provider test records a fabricated input shape and never exercises official Address serialization/output normalization.
3. Silent empty return — **PASS**: reviewed empty/undefined results are bounded parse failures whose callers fail closed; no error is silently converted to success.
4. FR coverage — **FAIL**: FR-006/FR-010 and T015's production issue prerequisite path lack a valid production-shaped acceptance proof.
5. Frozen surface — **PASS**: cycle-3 commit `6a851e7` changes only five WP03-owned source/test files and does not modify spec, plan, or contracts.
6. Locked decision — **PASS**: no generic/raw dispatcher, mutable send body, hidden approval effect, or local approval fallback was introduced.
7. Shared-file ownership — **PASS**: lane-c is exclusive to WP03 and the cycle-3 files are all in the declared ownership map.
8. Production fragility — **PASS**: new resolver failures are fail-loud, sanitized, and occur before dispatch; no bare transient-race rethrow was added.

## Downstream impact

WP06 and WP07 depend on WP03 and must rebase after the production Address-boundary correction.
