---
work_package_id: WP02
title: Governed DAO creation
dependencies:
- WP01
requirement_refs:
- C-005
- C-007
- C-009
- FR-004
- FR-005
- FR-006
- FR-007
- FR-013
- FR-017
- NFR-001
- NFR-002
- NFR-003
- NFR-004
tracker_refs: []
planning_base_branch: codex/18-test-assets-dao-nft-closure
merge_target_branch: codex/18-test-assets-dao-nft-closure
branch_strategy: Planning artifacts for this mission were generated on codex/18-test-assets-dao-nft-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/18-test-assets-dao-nft-closure unless the human explicitly redirects the landing branch.
subtasks:
- T006
- T007
- T008
- T009
- T010
assignee: ''
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
shell_pid: "92425"
history:
- timestamp: '2026-08-13T00:00:00Z'
  agent: codex
  action: Prompt generated via Spec Kitty tasks workflow
agent_profile: reviewer-renata
authoritative_surface: src/domain/dao-operation.ts
create_intent:
- src/adapters/dao-create-codec.ts
- src/adapters/dao-fixture-reader.ts
- tests/unit/dao-create-policy.test.ts
- tests/integration/dao-create-prepare-send.test.ts
- tests/provider-contract/dao-create-codec.test.ts
- tests/failpoint/dao-create-exactly-once.test.ts
- tests/security/dao-create-redaction.test.ts
execution_mode: code_change
owned_files:
- src/domain/dao-operation.ts
- src/services/dao-write-service.ts
- src/routes/dao-write.ts
- src/schemas/dao-write.ts
- src/adapters/dao-create-codec.ts
- src/adapters/dao-fixture-reader.ts
- tests/unit/dao-create-policy.test.ts
- tests/integration/dao-create-prepare-send.test.ts
- tests/provider-contract/dao-create-codec.test.ts
- tests/failpoint/dao-create-exactly-once.test.ts
- tests/security/dao-create-redaction.test.ts
role: reviewer
tags:
- dao
- governance
---

# WP02: Governed DAO Creation

## ⚡ Do This First: Load Agent Profile

Use `/ad-hoc-profile-load` to load `node-norris` as the implementer. Confirm WP01 is approved and read the Mission 18 spec, plan, data model, and governed fixture API before editing.

## Objective

Add a narrow, descriptor-bound `DAO_CREATE` prepare/send/reconcile workflow for the disposable `Nyx Governance Test DAO`, then structurally bind existing proposal/vote behavior to the confirmed DAO and governance Token.

## Non-Negotiable Boundary

- External callers provide stable `ONE_TOKEN_TEST`, never raw ABI threshold objects.
- The current deployed descriptor determines encoding. Encode/decode/readback must agree before use.
- Governance is fixed to REFERENDUM + TOKEN_BALLOT and the confirmed Mission 18 FT.
- The only harmless proposal action is the new DAO's allowlisted `UpdateMetadata` test-state path with zero ELF value.
- Treasury, network DAO, transfer, arbitrary targets, upgrade, and production configuration are rejected before persistence.
- Only `send({prepareId})` is accepted after durable same-owner LOCAL approval.
- This WP must not broadcast to a live chain.

## T006: Capture RED DAO Route And Policy Behavior

Add failing black-box and policy tests for:

1. `POST /dao/organizations/prepare` with the reviewed stable policy.
2. `POST /dao/organizations/send` accepting only `prepareId`.
3. Wrong chain/token/creator, stale descriptor, zero thresholds, extra fields, treasury/network flags, and expired inputs.
4. Safe approval preview content and secret redaction.
5. Existing proposal/vote routes refusing unconfirmed or mismatched DAO fixture identities.

## T007: Implement Descriptor-Bound Codec And Reader

- Resolve the current configured TomorrowDAO contract/descriptor set through injected readers.
- Convert `ONE_TOKEN_TEST` to the exact current `CreateDAOInput` structure.
- Bind `proposalTokenAmount=100000000` and `voteTokenAmount=100000000` atomic units for the confirmed 8-decimal Token.
- Encode, decode, normalize, and digest the payload before persistence.
- Decode the actual daoId from allowed logs and reread creator, governance token, mechanisms, thresholds, and contract set from public-node state.
- Return typed bounded errors within 15 seconds for descriptor or read drift.

## T008: Implement Governed Prepare/Send Routes

- Add schema validation with no unknown fields.
- Authorize seller wallet ownership and tDVV placement.
- Persist immutable operation, payload digest, descriptor hash, expected effect, expiry, and idempotency identity.
- Reuse the existing approval coordinator and dispatch service; do not sign in the route/service.
- `send` looks up the persisted intent by `prepareId`; replacement transaction parameters are forbidden.
- Preserve current error envelope and Trace ID behavior.

## T009: Bind Harmless Proposal And Vote Postconditions

- Require a confirmed `DaoFixture` matching the newly created daoId and governance Token.
- Permit only the configured DAO contract and `UpdateMetadata` test-state method.
- Bind title `Start Gateway Governance Test`, active window, scheme identity, zero ELF value, and payload digest.
- Bind vote option `APPROVED`, seller identity, exact `1 NYXGOV`, token balance, and any exact allowance/lock context.
- Reject any third-party target, transfer-like method, upgrade, treasury, or production setting.

## T010: Prove Fail-Closed And Exactly-Once Gates

Cover duplicate prepare/send, crash after signing, timeout, ambiguous provider response, mismatched daoId log, stale reader state, descriptor change, and provider-only success. No replacement transaction is created while reconciliation is unresolved.

## Test Strategy

Use fake descriptors/readers and the production repository/dispatch interfaces. Tests must prove behavior at HTTP and provider contract boundaries. Fixtures may simulate confirmation but may not call a public RPC or signer. Follow RED -> GREEN -> REFACTOR.

## Definition Of Done

- T006-T010 pass with focused unit, integration, provider-contract, failpoint, and security suites.
- DAO create appears in the closed approval/dispatch catalog from WP01.
- Preview and public readback expose only allowlisted values.
- Existing DAO proposal/vote behavior remains compatible.
- Typecheck and build pass.
- At least one implementation commit exists for WP02.

## Risks And Controls

- ABI threshold fields can drift: descriptor hash and round-trip codec are mandatory.
- daoId can be decoded from the wrong log: require configured contract/event and normalized identity.
- A low-level generic write can bypass policy: routes call only the typed DAO service.
- Provider success can mask chain failure: completion requires public-node reconciliation.

## Reviewer Guidance

Reject raw threshold objects, arbitrary contract/method inputs, zero threshold shortcuts, provider-only confirmation, mutable send payloads, signer use outside dispatch, or tests that reach a live chain. Verify that one-token semantics are atomic and tied to the exact confirmed FT decimals.

## Activity Log

- 2026-08-14T03:49:14Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Assigned agent via action command
- 2026-08-14T04:42:53Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Implementation commits d483eae and df86ed1 cleanup. Zero live RPC, signer, approval action, or broadcast. Focused 6 files and 51 tests passed. Non-doc full 137 passed and 3 skipped files, 2233 passed and 19 skipped tests. Full known downstream is 5 failures in readme-api-sync 3 and completion-audit 2, in-mission WP05 T025. lint typecheck build worker secret audit and diff gates passed. GATEWAY_POSTGRES_TEST_DSN unavailable. Charter selector section code-review-checklist was unavailable.
- 2026-08-14T04:44:17Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T04:55:45Z – user – shell_pid=92425 – Moved to planned
- 2026-08-14T05:01:12Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-14T05:57:15Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Cycle 2: bound DAO creation to the live TomorrowDAO descriptor and enforced fail-closed runtime capability composition.
- 2026-08-14T05:59:46Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T06:34:40Z – user – shell_pid=92425 – Cycle 2 supersedes the rejected cycle-1 artifact: reviewed descriptor-backed implementation and fail-closed production composition now satisfy the prior blockers. Review passed: 93 focused tests and all static gates passed.
