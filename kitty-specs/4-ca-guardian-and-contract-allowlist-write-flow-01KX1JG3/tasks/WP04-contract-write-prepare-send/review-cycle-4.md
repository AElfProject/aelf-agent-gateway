---
affected_files: []
cycle_number: 4
mission_slug: 4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3
reproduction_command:
reviewed_at: '2026-07-08T20:32:02Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP04
---

**Issue 1**: `sendAelfContractWrite` checks `toExistingContractWriteSendResult(intent)` before verifying that the resolved intent is actually `operation === "CONTRACT_WRITE"`. A same-owner transfer intent that has already been sent has `txId` plus terminal status, so posting that transfer `prepareId` to `/contracts/write/send` can return the transfer transaction result as if it were a contract-write duplicate. This violates the WP04 surface separation and the mission constraint that contract write send only operates on immutable `CONTRACT_WRITE` prepares.

**Required fix**: Validate `intent.operation === "CONTRACT_WRITE"` immediately after loading the owner-scoped intent and before duplicate/terminal fast-path handling, approval lookup, wallet lookup, or provider calls. Add an integration regression that prepares/approves/sends a transfer, then posts its `prepareId` to `/contracts/write/send` and asserts a non-2xx `UNSUPPORTED_OPERATION` (or equivalent fail-closed operation mismatch) response with no contract write provider call.
