---
affected_files: []
cycle_number: 2
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T21:07:59Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP06
---

WP06 T028 safe-stop after isolated read-only preflight.

The exact candidate revision passed offline gates and both same-owner EOA signer gates, but production reads are not READY. Gateway `/balances` returns `BALANCE_PROVIDER_UNAVAILABLE`, and `/defi/awaken/quotes` returns `DOMAIN_PROVIDER_UNAVAILABLE`. A direct Awaken public API probe returned one valid ELF -> USDT route for 0.001 ELF, so route/API/liquidity absence is disproved.

The failure is an owning implementation defect in WP05: `provider-worker/providers/eoa.ts::viewContract()` returns `{ value }`, while `PortkeyEoaRuntimeProvider.viewContract()` forwards the wrapper instead of the bare contract-view value expected by `ContractViewAdapter` and `DomainChainReadAdapter`. This prevents top-level `GetBalance`, `GetTokenInfo`, and `GetAllowance` fields from being parsed and blocks Awaken token-decimal reads.

No workaround may be added in WP06. No new chain prepare, approval, sign, send, submission, or broadcast occurred. The already-confirmed 0.03 tDVV setup transfer must not be replayed. Candidate process, isolated port/database, and temporary runtime were cleaned; normal port 8787 was untouched.

Resume WP06 only after WP05 is independently fixed/reviewed, the approved changes are synchronized into lane-f, the full offline gates pass, and a fresh isolated preflight proves balances plus Awaken ELF/USDT quote/pair READY with all write counters still zero.
