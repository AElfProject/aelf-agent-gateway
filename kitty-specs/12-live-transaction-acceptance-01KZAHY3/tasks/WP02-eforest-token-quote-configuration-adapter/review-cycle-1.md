---
affected_files:
  - path: src/adapters/eforest-adapter.ts
  - path: tests/provider-contract/token-quote-provider.test.ts
cycle_number: 1
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: curl -sS 'https://www.eforest.finance/api/app/seed/search-symbol-info?symbol=QZXAABCD&tokenType=FT'
reviewed_at: '2026-08-06T07:04:00Z'
reviewer_agent: orchestrator-live-contract-check
verdict: rejected
wp_id: WP02
review_artifact_override_at: "2026-08-06T07:28:00Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP02"
review_artifact_override_reason: "Review passed with artifact override: cycle 2 commit fb26ef0 resolves review-cycle-1 by enforcing the live eForest FT symbol contract ^[A-Z]{1,10}$ before SDK access; deletion testing fails on the pre-fix code, focused provider/config/bundle/security gates pass, no Token cap or write capability was added, and the only remaining global compiler diagnostics are the recorded WP04 dispatch dependency"
---

**Issue 1 [P1] - The adapter symbol boundary does not match the pinned eForest public FT quote contract.**

The live read-only provider check on 2026-08-06 shows that the pinned eForest mainnet endpoint accepts uppercase-letter FT symbols of length 1 through 10. It rejects symbols containing digits and symbols longer than 10 with `Invalid symbol pattern`. `src/adapters/eforest-adapter.ts` currently accepts only `^[A-Z][A-Z0-9]{5,15}$`, so it rejects valid one-to-five-letter symbols locally and sends invalid digit/eleven-to-sixteen-character symbols to the provider before failing closed.

Required change: validate the eForest lifecycle quote symbol as `^[A-Z]{1,10}$` before loading/calling the provider. Add positive boundary tests for one and ten letters and negative tests for digits and eleven letters. Every invalid request must fail before the SDK call. Do not change the generic AELF FT symbol policy in WP01 and do not add a default Token budget.

Live quote evidence (read-only, no wallet or transaction): available one-to-four-letter examples quoted 4 ELF; available five-to-ten-letter examples quoted 2 ELF. Price is dynamic evidence only and must not be hardcoded as an approved cap.
