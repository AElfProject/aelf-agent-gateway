---
affected_files:
- src/adapters/nft-seed-reader.ts
- src/schemas/nft-write.ts
- src/services/nft-write-service.ts
cycle_number: 6
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: >-
  pnpm exec vitest run tests/unit/nft-seed-policy.test.ts tests/integration/nft-seed-purchase.test.ts tests/provider-contract/nft-seed-quote-provider.test.ts tests/failpoint/nft-seed-exactly-once.test.ts tests/security/nft-seed-redaction.test.ts tests/integration/runtime-composition.test.ts --pool=threads --maxWorkers=1
reviewed_at: '2026-08-14T16:30:46Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 6

**Verdict**: Changes requested for implementation commit
`cdfe8da2dc7b1d6d24dd31926ac35e1e8aaa7a48`.

## P1 - Client-carried issuedQuote can forge an overlong local TTL

The stateless shape removes the process-local cache, but it treats the
client-carried `issuedQuote` timestamps as authoritative. Both
`NftWriteService.validateNftSeedQuote()` and `NftSeedReader.getQuote()` check
that `quotedAt` is not in the future and `expiresAt` is still in the future;
neither checks the data-model invariant
`expiresAt - quotedAt <= configured quoteTtlMs`.

`quoteDigest` is an unkeyed SHA-256 over public fields, so a caller can replace
the local window and recompute the digest. An independent production-class
probe supplied `quotedAt=2030-01-01`, `expiresAt=2031-01-01`, recomputed the
digest, and used a fresh provider response with the same stable terms. The
current `NftSeedReader` accepted it at `2030-06-01` and printed
`ACCEPTED_FORGED_151_DAY_LOCAL_WINDOW`. This violates the Mission 18 data model
and Cycle 4/5 local-TTL requirement even though the execution-time provider
re-quote itself is fresh.

Required remediation:

1. Inject the configured NFT quote TTL from production composition into the
   stateless validation boundary. Do not introduce another process-local
   cache.
2. Before any provider call or intent persistence, reject an issued window
   unless timestamps are finite, `quotedAt <= now < expiresAt`, and
   `0 < expiresAt - quotedAt <= configured quoteTtlMs`.
3. Apply the same rule on a fresh/restarted instance and with concurrent
   same-symbol quotes. Add a deterministic forged-long-expiry test that
   asserts the provider reader and repositories remain untouched.
4. Perform a deletion mutation of the TTL upper-bound check and prove that the
   forged-long-expiry test becomes RED.

## P2 - The required issuedQuote request field is absent from the approved API contract

`src/schemas/nft-write.ts` now makes `issuedQuote` required for
`POST /nfts/collections/seeds/purchase/prepare`, while
`contracts/governed-fixture-api.md` still defines the request with only
`quoteDigest`. A caller implementing the approved contract now receives a 400
response. Reconcile the implementation with the approved contract: either
preserve the existing body through a durable lookup, or formally record and
verify the stateless request shape through the mission's contract governance
and generated API checks. Do not modify WP05/WP06 status or implementation.

## Independent Evidence

- Canonical six-file focused suite: 6 files and 123 tests passed.
- Full suite: 2,305 passed, 19 skipped, 5 failed. All five failures are the
  already classified WP05 exact-docs/catalog residuals; the prior WP03
  production-composition failure is fixed.
- Provider-contract suite: 506 passed, 1 skipped. Security: 115 passed with 6
  unrelated health-chain skips. Ops: 208 passed.
- Typecheck, lint, build, worker build, official provider-runtime smoke, secret
  scan, dependency policy, and diff check passed.
- Independent detached mutation disabled the expected-quote digest
  recomputation. The provider suite became RED at the pre-provider-call
  assertion, confirming that integrity path is deletion-sensitive.
- Independent forged-window probe exposed the missing TTL upper-bound guard.
- No live prepare, approval, signing, send, submission, or broadcast occurred.

## Anti-pattern Checklist

- Dead code: PASS; `NftSeedReader` remains composed by `buildApp`.
- Synthetic fixture: PASS; focused HTTP/provider tests exercise production
  service and adapter paths, and the digest mutation becomes RED.
- Silent empty return: PASS.
- FR coverage: FAIL; the configured local-TTL upper bound and forged-window
  case have no enforcing test.
- Frozen surface: PASS.
- Locked decision: FAIL; the implementation contradicts the data-model TTL
  invariant and the approved prepare request shape.
- Shared ownership: PASS; the small production-composition test crossing was
  explicitly required by Cycle 5 feedback and is now green.
- Production fragility: FAIL; a caller-controlled expiry can outlive the
  configured freshness policy.
