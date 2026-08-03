---
affected_files:
- src/schemas/transfer.ts
- src/schemas/contract-write.ts
- src/schemas/ca-operations.ts
- src/services/transfer-service.ts
- src/services/contract-write-service.ts
- src/services/ca-operation-service.ts
- tests/contract/openapi.test.ts
- tests/integration/wallet-provisioning.test.ts
- tests/integration/ca-auth-session.test.ts
- tests/integration/ca-wallet-write-routing.test.ts
- tests/provider-contract/ca-worker.test.ts
cycle_number: 1
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command: pnpm test -- tests/contract/openapi.test.ts tests/integration/wallet-provisioning.test.ts tests/integration/ca-auth-session.test.ts tests/integration/ca-wallet-write-routing.test.ts tests/provider-contract/ca-worker.test.ts
reviewed_at: '2026-07-11T21:43:57Z'
reviewer_agent: codex
verdict: rejected
wp_id: WP06
---

# WP06 Review Cycle 1 - Changes Requested

## Verdict

Reject WP06. The implementation establishes the CA provisioning/auth/dispatch architecture and all current tests pass, but the frozen 0.2.0 prepare contract is not implemented and T025/T027/T028/T029 lack deletion-resistant evidence for several production paths.

## Blocking Findings

### 1. HIGH - All four prepare routes still accept requests without `idempotencyKey`

The frozen mission contract says `POST /wallets` and all four prepare routes require `idempotencyKey` (`contracts/production-closure-contract.md:9`). However, the request schemas omit it from `required` at `src/schemas/transfer.ts:24-36`, `src/schemas/contract-write.ts:5-19`, and `src/schemas/ca-operations.ts:27-50`. The service interfaces and persistence paths preserve the old optional behavior at `src/services/transfer-service.ts:29-37,204-226`, `src/services/contract-write-service.ts:37-44,175-196`, and `src/services/ca-operation-service.ts:35-50,125-169,199`.

Required remediation: make the field required at schema, route and service boundaries for transfer, contract write, CA recover and guardian mutation; normalize it as a required bounded value; add OpenAPI and HTTP tests proving omission/blank values fail before repository/provider calls and same-key different-payload conflicts remain 409.

### 2. HIGH - T028 does not prove CA contract writes route through manager-forward

`tests/integration/ca-wallet-write-routing.test.ts:65-132` exercises only CA transfer and EOA transfer. It never prepares/sends `/contracts/write/prepare`, so deleting or bypassing CA contract-write routing would leave the test green. This misses FR-014 and T028, which explicitly require both CA transfer and contract write to use the CA signer while the EOA signer call count remains zero.

Required remediation: add a configured allowlisted contract-write integration flow for persisted CA and EOA wallets, bind a READY auth session to the CA intent, send it, and assert exactly one selected signer with zero calls to the opposite signer.

### 3. HIGH - The actual pinned CA adapter has no provider-contract coverage for ManagerForwardCall or registration/recovery mapping

The official-adapter tests at `tests/provider-contract/ca-worker.test.ts:699-988` cover SocialRecovery and guardian input shapes, but not the production `ManagerForwardCall` branch at `provider-worker/providers/ca.ts:2199-2237` or the pinned `registerWallet`/`recoverWallet`/`saveKeystore` mapping at `provider-worker/providers/ca.ts:2050-2139`. Gateway routing tests use a fabricated worker response, so a regression in protobuf argument encoding, chain-qualified address normalization, official method selection, or provider request shape would not fail.

Required remediation: use the actual `createPortkeyCaSdk` boundary with controlled AElf/module fakes to assert both transfer and arbitrary contract-write ManagerForwardCall inputs, target protobuf encoding and signed tx output; add register and recovery mapping tests that prove secrets remain worker-local and `saveKeystore` receives the validated result only.

### 4. HIGH - T025 and T029 acceptance matrices are only partially represented

`tests/integration/wallet-provisioning.test.ts:41-133` proves same-process same-key concurrency and owner-scoped polling, but does not inject provider failure, DB finalize failure, restart/poll recovery, or prove the same provisioning/provider identity is reused. `tests/integration/ca-auth-session.test.ts:55-322` covers owner isolation, one replay, and persisted guardian action, but lacks explicit cross-purpose, target/chain/hash mismatch, TTL expiry, challenge cooldown/idempotency mismatch and single-consume integration cases required by T029. Some lower worker tests cover isolated mechanics, but they do not prove the Gateway binding and error mapping.

Required remediation: add focused integration/provider-contract tests for each named matrix item. A DB-finalize failure must recover through the same provision without another provider create; auth tests must prove the provider is not called when Gateway target binding fails and that cooldown/replay/expiry errors remain stable and fail closed.

## Review Checklist

- Contract round-trip: **FAIL** - prepare idempotency requirement is absent.
- FR-014 / wallet routing: **FAIL** - CA contract-write and actual manager-forward path are not protected by tests.
- FR-015 / auth binding: **FAIL** - implementation appears bound, but the required integration matrix is incomplete.
- FR-016 / secret boundary: **PASS** - security scan and focused secret tests pass; no code/proof/key/raw signed tx was found in Gateway persistence/output/log/audit surfaces.
- Dead code / fake FR coverage: **FAIL** - production CA ManagerForwardCall can be removed while current routing tests remain green.
- Frozen files / shared ownership: **PASS with coordination required** - remediation touches earlier contract/service surfaces; record it in the WP06 fix commit and revalidate dependents.

## Verification Evidence

- `pnpm lint`: PASS.
- `pnpm build`: PASS.
- `pnpm worker:build`: PASS.
- Full suite: PASS, 429 passed / 3 skipped.
- `pnpm test:security`: PASS, secret scan clean.
- `pnpm test:provider`: PASS, 59/59.
- `pnpm test:contract`: PASS, 19/19.
- Coverage command completes, but global 80.24% lines / 70.31% branches remains a WP08 release blocker rather than a WP06-only rejection reason.

## Downstream Impact

WP07 has not started. Rebase/revalidate it after WP06 corrections because the prepare schema and service input types are shared production contracts.
