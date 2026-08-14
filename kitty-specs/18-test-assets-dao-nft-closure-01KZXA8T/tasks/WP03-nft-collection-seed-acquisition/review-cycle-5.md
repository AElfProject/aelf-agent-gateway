---
affected_files:
- src/adapters/nft-seed-reader.ts
- tests/integration/runtime-composition.test.ts
cycle_number: 5
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: >-
  pnpm exec vitest run tests/unit/nft-seed-policy.test.ts tests/integration/nft-seed-purchase.test.ts tests/provider-contract/nft-seed-quote-provider.test.ts tests/failpoint/nft-seed-exactly-once.test.ts tests/security/nft-seed-redaction.test.ts tests/integration/runtime-composition.test.ts --pool=threads --maxWorkers=1
reviewed_at: '2026-08-14T15:28:09Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 5

**Verdict**: Changes requested. This artifact preserves and supersedes neither
the Cycle 4 production feedback nor the approved Cycle 3 record; it reviews
implementation commit `847bfb812f2db535f56a38d2fadb20da056e7702`.

## P1 - Execution-time quote validation depends on process-local, single-entry state

`NftSeedReader` stores the issued quote in an instance-local `Map` keyed only by
collection symbol. A fresh quote obtained from Gateway instance A cannot be
prepared through instance B, and an application restart loses the quote before
the required provider re-quote. In either case, line 42 rejects the digest as
unavailable without performing execution-time revalidation. A second quote for
the same symbol also overwrites the first still-fresh digest.

This does not satisfy the production multi-instance/restart contract or the
Cycle 4 requirement that the immutable issued digest/local window be checked
against an execution-time exact re-quote. It also leaves no coverage for two
readers sharing one durable contract, restart between GET and prepare, or two
concurrent fresh quotes for the same fallback.

Required remediation:

1. Remove the correctness dependency on per-process, latest-by-symbol memory.
   Preserve the issued canonical quote/window through a shared durable or
   stateless verifiable contract keyed by the exact digest, consistent with the
   existing production composition.
2. At prepare time, load/verify that exact issued quote, reject expired or
   mismatched identity, then perform the provider re-quote and compare the full
   stable execution terms before persistence.
3. Add deletion-sensitive multi-instance, restart, and same-symbol concurrent
   quote tests. A valid unexpired digest must reach the exact re-quote on any
   production instance; missing, expired, replaced, or drifted data must fail
   before intent persistence.

## P1 - The canonical production-composition gate is red after the symbol contract change

The target commit correctly changes the provider request from `NYXART-0` to
base symbol `NYXART`, but `tests/integration/runtime-composition.test.ts:120`
still echoes the request symbol as the provider response and line 166 still
expects `NYXART-0`. The adapter therefore receives `NYXART` instead of the
required full returned identity `NYXART-0`, fails closed, and the real
`buildApp` route test returns `500 INTERNAL_ERROR` instead of `200`.

This is WP03's existing production-composition coverage from commit `7eb45d9`,
not the separately classified WP05 exact-docs/catalog residual. Update the
fixture to model the production request/response asymmetry and assert outbound
base symbol plus returned full symbol. The canonical focused command and full
suite must then pass apart from explicitly owned downstream residuals.

## Independent Evidence

- Canonical focused command: 120 passed, 1 failed; the sole failure is the
  production-composition regression above.
- Full suite: 2,302 passed, 19 skipped, 6 failed. Five failures are the known
  exact-72/current-75 documentation parity work; the sixth is this WP03 gate.
- Independent detached mutation: replacing both base-symbol mappings with full
  symbols made 3 provider contract tests fail.
- Independent detached mutation: bypassing execution-time term comparison made
  all 6 symbol/type/availability/payment/price/contract-set drift tests fail.
- Typecheck, lint, build, worker build, provider-contract, provider-runtime,
  ops, security, secret scan, dependency policy, catalog verification, and diff
  check passed. `docs:api:check` remains the classified exact-docs residual.
- No live prepare, approval, signing, send, submission, or broadcast occurred.

## Anti-pattern Checklist

- Dead code: PASS.
- Synthetic fixture: FAIL; the production-composition fixture still models the
  pre-Cycle-4 provider identity contract.
- Silent empty return: PASS.
- FR coverage: FAIL; execution re-quote lacks multi-instance/restart coverage.
- Frozen surface: PASS.
- Locked decision: PASS; the fixed fallback and NFT identity remain closed.
- Shared ownership: FAIL; a changed provider contract left its existing
  production-composition consumer red.
- Production fragility: FAIL; quote authorization depends on process-local,
  latest-by-symbol memory.
