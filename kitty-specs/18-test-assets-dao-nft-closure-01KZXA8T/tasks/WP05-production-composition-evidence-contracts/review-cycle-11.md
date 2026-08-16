---
affected_files: []
cycle_number: 11
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T22:29:59Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

Live T028 rejected the approved production read composition with `CONTRACT_ADDRESS_NORMALIZATION_MISMATCH`.

Evidence:
- Domain-provider config intentionally stores chain-formatted AElf contract addresses.
- Production `PublicNodeBalanceProvider` and Gateway Awaken pass those values through `DomainChainReadAdapter` / `ContractViewAdapter` to the Official AElf Node SDK.
- A chain-formatted tDVV MultiToken contract deterministically fails as `PUBLIC_NODE_BALANCE_UNAVAILABLE` / Gateway 503.
- The identical reader/provider/circuit/node call succeeds with the base contract and returns seller raw ELF balance `1483501250`.
- Direct Awaken succeeded only because its diagnostic config hard-coded base contract addresses; it is not production Gateway evidence.

Required TDD correction:
1. Add RED coverage proving the production contract-view boundary accepts both base and correctly chain-formatted AELF/tDVV contract addresses but passes the base address to the Official SDK/provider.
2. Prove a formatted address whose suffix differs from `input.chainId` fails closed before any provider call.
3. Add/extend a production `PublicNodeBalanceProvider` regression using chain-formatted configured MultiToken addresses and proving a successful `/balances`-equivalent read.
4. Add/extend the production Gateway Awaken regression so configured chain-formatted token contracts support worker/official `GetTokenInfo` decimals and a typed ELF -> USDT quote.
5. Implement the smallest shared boundary normalization. Do not hard-code individual contract addresses, mutate domain config, or add consumer-specific fallbacks.
6. Preserve provider circuits, error sanitization, route policy, worker `{ value }` unwrapping, and all fail-closed behavior.
7. Run focused tests, typecheck, lint, build, provider-runtime smoke, security/secret gates, full suite, and exact-revision 22-gate release verification with isolated PostgreSQL. Prove no live prepare, approval, sign, send, submission, or broadcast.

Do not edit WP06 evidence beyond Kitty feedback/status, use direct probes as a Gateway substitute, touch normal 8787, or access/print wallet secrets.
