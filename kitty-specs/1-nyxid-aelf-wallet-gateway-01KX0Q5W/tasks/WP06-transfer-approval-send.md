---
work_package_id: WP06
title: Transfer Prepare, Approval, Send, and Idempotency
dependencies:
- WP03
- WP04
- WP05
requirement_refs:
- FR-007
- FR-008
- FR-009
- FR-010
tracker_refs: []
planning_base_branch: feat/1-nyxid-aelf-wallet-gateway
merge_target_branch: feat/1-nyxid-aelf-wallet-gateway
branch_strategy: Planning artifacts for this mission were generated on feat/1-nyxid-aelf-wallet-gateway. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/1-nyxid-aelf-wallet-gateway unless the human explicitly redirects the landing branch.
subtasks:
- T027
- T028
- T029
- T030
- T031
- T032
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-08T11:27:14Z'
  event: created
agent_profile: node-norris
authoritative_surface: src/services/
create_intent:
- src/domain/risk-policy.ts
- src/domain/approval-state.ts
- src/services/transfer-service.ts
- src/services/approval-service.ts
- src/routes/transfers.ts
- src/routes/approvals.ts
- src/schemas/transfer.ts
- src/schemas/approval.ts
- tests/unit/risk-policy.test.ts
- tests/unit/approval-state.test.ts
- tests/integration/transfer-prepare-send.test.ts
execution_mode: code_change
owned_files:
- src/domain/risk-policy.ts
- src/domain/approval-state.ts
- src/services/transfer-service.ts
- src/services/approval-service.ts
- src/routes/transfers.ts
- src/routes/approvals.ts
- src/schemas/transfer.ts
- src/schemas/approval.ts
- tests/unit/risk-policy.test.ts
- tests/unit/approval-state.test.ts
- tests/integration/transfer-prepare-send.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `data-model.md`, WP03/WP04/WP05 outputs, and the transfer contract.

## Objective

Implement the safe write path: prepare transfer, require approval, then send by immutable prepare id only.

## Context

This is the highest-risk WP. All signing/broadcast behavior must be behind a seam and must be unreachable unless the approval state and payload hash checks pass.

## Subtasks

### T027 — Risk policy

- Implement MVP defaults: allowed chains AELF/tDVV, allowed symbol ELF, max single 5, max daily 20, approval TTL 300s, memo prefix `nyxid:`.
- Return explicit denial reasons.
- Keep admin override seam but default high-risk operations off.

### T028 — Approval state and payload hash

- Implement valid transitions from `data-model.md`.
- Implement deterministic payload hash from owner, wallet, from/to, symbol, raw amount, chain, memo, and operation.
- Unit test all valid and invalid transitions.

### T029 — Transfer prepare

- Validate identity, wallet ownership, chain, address, amount precision, balance, fee estimate seam, policy, and idempotency.
- Create TxIntent and ApprovalEvent.
- Return approval summary with `prepareId`, risk, expiration, and approval URL.

### T030 — Local approval endpoints

- Implement `getAelfApproval` and `decideAelfApproval`.
- Enforce owner/approver identity and expiration.
- Deny terminal-state mutation.

### T031 — Transfer send

- Request schema must be `additionalProperties:false` with only `prepareId`.
- Recompute payload hash, verify approval, verify expiration, then call signing/broadcast seam.
- If already sent with txId, return existing result without rebroadcast.

### T032 — Forbidden transition tests

- Cover no approval, denied approval, expired approval, payload mismatch, wrong owner, insufficient balance, over limit, duplicate idempotency key, and duplicate send.
- Include security assertion that send body with `to` or `amount` is rejected.

## Branch Strategy

Planning/base branch and merge target are both `feat/1-nyxid-aelf-wallet-gateway`. WP06 waits for persistence, wallet/balance, and transaction read seams.

## Definition of Done

- All write tests pass.
- No chain write can happen without approved, unexpired, matching payload intent.
- Duplicate send does not duplicate broadcast.

## Activity Log

- 2026-07-08T13:55:29Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Moved to planned
- 2026-07-08T13:56:15Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T14:04:55Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – WP06 implementation ready for review: commit bd78fe3 adds governed transfer prepare, local approval, send-by-prepareId, immutable payload hash, default risk policy, idempotency, expiration, and signer seam. Validation in lane-f passed: pnpm test, pnpm build, pnpm lint, pnpm test:security, pnpm test:contract. Hygiene passed before submission: target ancestor exit 0 and no kitty-specs diff.
- 2026-07-08T14:05:27Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T14:15:31Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T14:17:57Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Re-entering implementation to address review-cycle-3 feedback: add WP06 shared API-surface coordination evidence and make malformed estimatedFeeJson fail loudly instead of silently returning undefined.
- 2026-07-08T14:19:45Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – WP06 review-cycle-3 fixes ready: commit 4906623 makes malformed estimatedFeeJson fail loudly with TRANSFER_FEE_ESTIMATE_INVALID and adds an integration regression; commit 2321c69 records shared coordination for src/app.ts, src/plugins/openapi.ts, and tests/contract/openapi.test.ts. Validation after code fix passed: pnpm test, pnpm build, pnpm lint, pnpm test:security, pnpm test:contract. Hygiene passed before submission: target ancestor exit 0 and no kitty-specs diff.
- 2026-07-08T14:19:59Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T14:24:46Z – user – shell_pid=84410 – Arbiter override for stale rejected artifacts: review-cycle-3 blockers are resolved. Commit 2321c69 records WP06 shared write-route coordination for src/app.ts, src/plugins/openapi.ts, and tests/contract/openapi.test.ts with WP04/WP05 compatibility. Commit 4906623 removes silent malformed estimatedFeeJson parsing and fails loud with TRANSFER_FEE_ESTIMATE_INVALID, covered by integration test. Gates passed: pnpm test/build/lint/test:security/test:contract. Core send gate remains prepareId-only; unapproved/denied/expired/payload mismatch/wrong owner do not reach signer; duplicate send reuses txId without rebroadcast.
