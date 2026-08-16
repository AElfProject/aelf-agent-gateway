---
affected_files: []
cycle_number: 5
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T19:44:43Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP04
---

# WP04 live-preflight rejection

The production-price preflight double-counts an exact payment allowance and the purchase that consumes that same allowance.

1. With both approved SEED quotes at `2 ELF` and current AELF ELF allowance `0`, the current all-step projection adds `2 + 2` for the FT allowance/purchase and another `2 + 2` for the NFT allowance/purchase. It therefore reports at least `8 ELF` before fees even though the bounded chain effects spend `4 ELF` and both allowances are exact prerequisites for those same purchases.
2. This contradicts Mission 18 `research.md` R9 (avoid double-counting released prerequisites) and `data-model.md` (existing allowance is not spent budget; Token/NFT quantities do not enter ELF totals). The operator-approved AELF hard cap remains `4.75 ELF`; do not widen it.
3. Add a RED black-box preflight test using the real fixture step order, `2 ELF` FT/NFT quotes, zero current allowance, and bounded fee reserves. It must prove READY under `4.75 ELF`, retain exact allowance checks, and keep prepare/approval/sign/send/broadcast/effect counters at zero.
4. Preserve execute-time cap enforcement, exact allowance limits, per-chain separation, and fail-closed handling. Do not treat non-ELF SEED/NFT quantities as ELF exposure.

