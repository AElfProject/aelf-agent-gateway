---
affected_files: []
cycle_number: 10
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T21:08:07Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

Live T028 rejected the approved WP05 production composition because the worker-backed contract-view boundary returns the transport wrapper instead of the domain value.

Observed facts:
- `provider-worker/providers/eoa.ts::viewContract()` intentionally returns `{ value }` as the worker RPC result.
- `src/adapters/portkey-eoa-runtime-provider.ts::viewContract()` currently returns the entire worker result.
- Downstream `ContractViewAdapter` and `DomainChainReadAdapter` expect the bare contract-view value and parse top-level `balance`, token info/decimals, and allowance fields.
- An isolated production candidate therefore returns `BALANCE_PROVIDER_UNAVAILABLE` and `DOMAIN_PROVIDER_UNAVAILABLE` for Awaken quote construction.
- Direct Awaken public API returned a valid one-split ELF -> USDT route for 0.001 ELF, so this is not a route, endpoint, or liquidity blocker.

Required correction (TDD):
1. Add a RED unit/contract regression proving the production `PortkeyEoaRuntimeProvider` unwraps worker `{ value: contractResult }` and never exposes the transport wrapper downstream.
2. Add or extend a worker-backed production integration/black-box regression proving `/balances` can parse `GetBalance` through the real composition boundary.
3. Add or extend the Awaken quote regression so token decimals obtained through the worker contract view allow a typed ELF -> USDT quote instead of `DOMAIN_PROVIDER_UNAVAILABLE`.
4. Implement the smallest fix in the owning adapter boundary. Preserve worker RPC schema, other RPC methods, error sanitization, provider readiness semantics, and all fail-closed behavior.
5. Run focused tests, typecheck, lint, build, provider-runtime smoke, security/secret gates, full suite, and exact-revision release verification. Prove no live prepare, approval, sign, send, submission, or broadcast.

Do not edit WP06 evidence, use a test-only fallback, or compensate in balance/Awaken consumers. Do not touch the normal 8787 process or any wallet secret.
