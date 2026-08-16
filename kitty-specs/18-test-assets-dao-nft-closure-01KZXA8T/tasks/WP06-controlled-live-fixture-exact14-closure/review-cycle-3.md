---
affected_files: []
cycle_number: 3
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T22:29:48Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP06
---

WP06 T028 safe-stop at exact candidate revision `5811b805e207a5abae1d02e3d488f6c9615fb20e`.

Offline release verification passed 22/22. Both approved EOA signer gates passed without signing or broadcasting. Isolated recovery proved two EOA profiles owned by `local-operator`, distinct seller/buyer addresses, signer-address matches, mutable rows zero, and Mobile deliveries zero. The candidate kept global writes, dispatch, poller, and every domain prepare/send path disabled.

Fresh public preflight found owning implementation blocker `CONTRACT_ADDRESS_NORMALIZATION_MISMATCH`. Domain-provider config correctly normalizes the tDVV MultiToken address to chain-formatted `ELF_7RzVGiuVWkvL4VfVHdZfQF2Tri3sgLe9U991bohHFfSRZXuGX_tDVV`. Production `PublicNodeBalanceProvider` forwards that formatted contract to the Official AElf Node SDK and returns `PUBLIC_NODE_BALANCE_UNAVAILABLE` / Gateway 503. The identical bounded `DomainChainReadAdapter` call through the same provider, circuit, and node succeeds when given base contract `7RzVGiuVWkvL4VfVHdZfQF2Tri3sgLe9U991bohHFfSRZXuGX`, reading seller tDVV raw ELF balance `1483501250`. Gateway Awaken composition obtains its token contract from the same formatted config, so a direct probe with a hard-coded base address cannot substitute for Gateway readiness.

No WP06 workaround is allowed. No chain prepare, approval, sign, send, submission, broadcast, or effect occurred. All candidate Gateway/worker/PostgreSQL processes, ports, sockets, and temporary directories were cleaned; normal port 8787 was untouched.

Resume only after WP05 independently normalizes contract addresses at the provider boundary, preserves chain-suffix mismatch fail-closed semantics, passes reviewed production balance and Gateway Awaken regressions, is synchronized into lane-f, and a fresh exact-revision 22/22 plus full public preflight is READY.
