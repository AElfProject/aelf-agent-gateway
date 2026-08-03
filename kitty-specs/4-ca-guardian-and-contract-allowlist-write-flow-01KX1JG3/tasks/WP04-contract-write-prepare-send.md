---
work_package_id: WP04
title: Contract Write Prepare Approval Send
dependencies:
- WP02
requirement_refs:
- FR-005
- FR-006
- FR-007
- FR-008
- FR-009
tracker_refs: []
planning_base_branch: feat/3-credential-node-live-integration
merge_target_branch: feat/3-credential-node-live-integration
branch_strategy: Planning artifacts for this mission were generated on feat/3-credential-node-live-integration. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/3-credential-node-live-integration unless the human explicitly redirects the landing branch.
base_branch: kitty/mission-4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3
base_commit: 94720c04edf22ea4eff7422efdd4f3f070c785f9
created_at: '2026-07-08T19:22:00+00:00'
subtasks:
- T012
- T013
- T014
- T015
agent: "codex:gpt-5:node-norris:reviewer"
shell_pid: "84410"
history: []
agent_profile: node-norris
authoritative_surface: src/services/
create_intent:
- src/services/contract-write-service.ts
- src/routes/contract-write.ts
- src/schemas/contract-write.ts
- tests/integration/contract-write-prepare-send.test.ts
execution_mode: code_change
model: gpt-5
owned_files:
- src/services/contract-write-service.ts
- src/routes/contract-write.ts
- src/schemas/contract-write.ts
- src/db/repositories/tx-intent-repository.ts
- tests/integration/contract-write-prepare-send.test.ts
- tests/contract/openapi.test.ts
role: implementer
tags: []
---

## Do This First: Load Agent Profile

```bash
/ad-hoc-profile-load node-norris
```

Read `spec.md`, `plan.md`, `data-model.md`, WP02 output, and existing transfer approval tests.

## Objective

Add allowlisted contract write prepare/send with the same safety posture as transfer send: immutable prepare payload, approval gate, idempotency, audit, and safe provider failure mapping.

## Subtasks

### T012 - Add prepare route/service and intent creation

- Validate allowlist and params.
- Create `CONTRACT_WRITE` intent with payloadHash.
- Create approval event and return risk summary.

### T013 - Add send route/schema and approval gate

- `sendAelfContractWrite` accepts only `prepareId`.
- Reject pending, denied, expired, wrong-owner, payload mismatch and terminal intents.

### T014 - Implement provider boundary and failure mapping

- Add contract write provider interface.
- Map provider unavailable/broadcast failure without leaking internals.
- Do not mark intent sent before txId is known.

### T015 - Cover contract write edge cases

- Tests for successful approved send.
- Tests for duplicate send returning same txId.
- Tests for policy denied, approve cap exceeded and provider failure.

## Validation

```bash
pnpm test -- tests/integration/contract-write-prepare-send.test.ts
pnpm test:contract
pnpm lint
pnpm build
```

## Definition of Done

- Contract write follows prepare -> approval -> send.
- Send body is `prepareId` only.
- Duplicate send does not rebroadcast.

## Activity Log

- 2026-07-08T20:05:22Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T20:14:02Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: lane-d commit 4aeac29 adds prepareAelfContractWrite/sendAelfContractWrite routes, immutable send schema, ContractWriteService with CONTRACT_WRITE tx intent + approval creation, approved-only broadcast, duplicate-send dedupe, payloadHash tamper detection, provider failure mapping without leaking internals, OpenAPI send-body contract coverage, and HTTP integration tests. Validation passed: pnpm test -- tests/integration/contract-write-prepare-send.test.ts; pnpm test -- tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts; pnpm test:contract; pnpm lint; pnpm build.
- 2026-07-08T20:14:38Z – reviewer:default:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T20:21:40Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T20:24:31Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T20:29:33Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Reviewer cycle fix committed in lane-d as 83e6b5f. Closed both WP04 blockers: paramsSchema is enforced by the shared contract allowlist before provider calls and before tx_intents/approval_events are created, returning CONTRACT_PARAMS_INVALID on invalid params; approval summaries are now operation-aware and return CONTRACT_WRITE contractAddress/methodName/paramsHash/payloadHash instead of transfer-shaped summaries. Validation passed: reviewer reproduction probe, pnpm test -- tests/unit/contract-allowlist.test.ts tests/integration/contract-write-prepare-send.test.ts, pnpm test -- tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts, pnpm test:contract, pnpm lint, pnpm build, pnpm test:security.
- 2026-07-08T20:29:57Z – codex:gpt-5:node-norris:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T20:32:02Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T20:32:43Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T20:35:21Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Cycle 4 fix committed in lane-d as a0a90b8. sendAelfContractWrite now validates intent.operation === CONTRACT_WRITE immediately after owner-scoped intent lookup, before duplicate/terminal fast-path handling, approval lookup, wallet lookup, or provider calls. Added HTTP regression that prepares/approves/sends a transfer, then posts the transfer prepareId to /contracts/write/send and asserts UNSUPPORTED_OPERATION with no contract write provider call. Validation passed: pnpm test -- tests/integration/contract-write-prepare-send.test.ts; pnpm test -- tests/unit/contract-allowlist.test.ts tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts; pnpm test:contract; pnpm lint; pnpm build; pnpm test:security.
- 2026-07-08T20:35:45Z – codex:gpt-5:node-norris:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T20:36:59Z – codex:gpt-5:node-norris:reviewer – shell_pid=84410 – Review passed: WP04 prepare/approval/send flow is operation-scoped and fail-closed. Verified paramsSchema enforcement occurs before provider/intent/approval, approval summaries are CONTRACT_WRITE-shaped, send body is prepareId-only, duplicate sends do not rebroadcast, transfer prepareIds fail with UNSUPPORTED_OPERATION before contract provider calls, provider failures do not mark sent before txId, and OpenAPI contract remains constrained. Anti-pattern checklist PASS/N/A: production call sites present, tests exercise real HTTP/service paths, no silent empty failure, FR-005..FR-009 covered by assertions, no frozen surface touched, no forbidden raw signer/recover/guardian exposure, shared-file coordination noted in prior move-task notes, and production throws are fail-loud policy/provider/approval guards. Reviewer validation passed: pnpm test -- tests/integration/contract-write-prepare-send.test.ts; pnpm test:contract; pnpm lint; pnpm build.
